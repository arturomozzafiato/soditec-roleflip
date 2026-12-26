"""
SoDiTEC · RoleFlip — Bùi Khánh Linh 100-Epoch Bilingual Voice Fine-Tuning (`train_linh_100ep.py`)
Pulls Khánh Linh's 154 studio-clean clips (~20.11 min) from `r2://roleflip-media/voice-datasets/linh/`,
fine-tunes on top of Nhật Minh's 265-epoch bilingual base checkpoint (`voice-model/model_ema.safetensors`)
on NVIDIA L4 GPU so Khánh Linh inherits accurate bilingual pronunciation while preserving her timbre,
and promotes the trained model + 5 verification samples directly to `r2://roleflip-media/voice-models/linh/`
+ hot-reloads `roleflip-voice` (`/v1/reload?voice_id=linh`).
"""

import concurrent.futures
import json
import math
import os
import random
import shutil
import subprocess
import threading
import time
import urllib.request
import warnings
from datetime import datetime, timezone
from pathlib import Path

import boto3
import numpy as np
import pyloudnorm as pyln
import soundfile as sf
import torch
import torchaudio
from datasets import Dataset as ArrowDataset
from datasets.arrow_writer import ArrowWriter
from safetensors.torch import load_file, save_file

from f5_tts.infer.utils_infer import infer_process, load_model, load_vocoder, preprocess_ref_audio_text
from f5_tts.model import CFM, DiT, Trainer
from f5_tts.model.dataset import CustomDataset
from f5_tts.model.utils import convert_char_to_pinyin, get_tokenizer

from text_norm import normalize_bilingual_tts_text

warnings.filterwarnings("ignore", category=UserWarning)

TARGET_SR = 24000
N_MEL = 100
HOP_LENGTH = 256
WIN_LENGTH = 1024
N_FFT = 1024
MEL_SPEC_TYPE = "vocos"

F5TTS_BASE_CFG = dict(
    dim=1024,
    depth=22,
    heads=16,
    ff_mult=2,
    text_dim=512,
    text_mask_padding=False,
    conv_layers=4,
    pe_attn_head=1,
)


def make_r2_client():
    account_id = os.environ["R2_ACCOUNT_ID"].strip()
    return boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name="auto",
    )


def upload_status(s3, bucket: str, prefix: str, payload: dict) -> None:
    payload = {**payload, "updatedAt": datetime.now(timezone.utc).isoformat()}
    body_bytes = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    try:
        s3.put_object(
            Bucket=bucket,
            Key=f"{prefix}/training_status.json",
            Body=body_bytes,
            ContentType="application/json; charset=utf-8",
            CacheControl="no-store",
        )
    except Exception as exc:
        print(f"[status-warn] {prefix}: {exc}", flush=True)


def clean_master_audio(wav_path: Path, out_wav_path: Path) -> float:
    audio, sr = sf.read(str(wav_path), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if sr != TARGET_SR:
        t = torch.from_numpy(audio).unsqueeze(0)
        audio = torchaudio.functional.resample(t, sr, TARGET_SR).squeeze(0).numpy()

    # 75 Hz high-pass filter to remove desk rumble
    t_hp = torch.from_numpy(audio).unsqueeze(0)
    audio = torchaudio.functional.highpass_biquad(t_hp, TARGET_SR, 75.0).squeeze(0).numpy()

    # Trim dead air while preserving 90ms lead-in and 130ms trail-out
    abs_a = np.abs(audio)
    thresh = max(0.0045, float(np.percentile(abs_a, 99.5)) * 0.018)
    active = np.where(abs_a > thresh)[0]
    if active.size > 0:
        pad_pre = int(0.09 * TARGET_SR)
        pad_post = int(0.13 * TARGET_SR)
        s_idx = max(0, int(active[0]) - pad_pre)
        e_idx = min(audio.shape[0], int(active[-1]) + pad_post)
        audio = audio[s_idx:e_idx]

    # Loudness normalization to -20.0 LUFS
    meter = pyln.Meter(TARGET_SR)
    try:
        loudness = meter.integrated_loudness(audio)
        if np.isfinite(loudness) and loudness > -55.0:
            audio = pyln.normalize.loudness(audio, loudness, -20.0)
    except Exception:
        pass

    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > 0.88:
        audio = audio * (0.88 / peak)

    fade = min(int(0.008 * TARGET_SR), max(1, audio.shape[0] // 8))
    if fade > 1:
        ramp = 0.5 * (1.0 - np.cos(np.pi * np.arange(fade, dtype=np.float32) / fade))
        audio[:fade] *= ramp
        audio[-fade:] *= ramp[::-1]

    sf.write(str(out_wav_path), audio.astype(np.float32), TARGET_SR, subtype="PCM_16")
    return round(float(audio.shape[0]) / TARGET_SR, 3)


def wav_to_mp3_bytes(wav: np.ndarray, sr: int) -> bytes:
    arr = np.asarray(wav, dtype=np.float32).reshape(-1)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if peak > 0.85:
        arr = arr * (0.85 / peak)
    pcm16 = (arr * 32767.0).astype(np.int16).tobytes()
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sr),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-ar",
            "44100",
            "-b:a",
            "192k",
            "-q:a",
            "0",
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=pcm16,
        capture_output=True,
        check=True,
    )
    return proc.stdout


def main():
    t0 = time.time()
    bucket = os.environ.get("R2_BUCKET_NAME", "roleflip-media").strip()
    dataset_prefix = os.environ.get("DATASET_PREFIX", "voice-datasets/linh").strip().strip("/")
    model_out_prefix = os.environ.get("MODEL_OUT_PREFIX", "voice-models/linh").strip().strip("/")
    epochs = int(os.environ.get("TRAIN_EPOCHS", "100"))
    live_service_url = os.environ.get("LIVE_SERVICE_URL", "").strip().rstrip("/")
    api_key = os.environ.get("CUSTOM_TTS_API_KEY", "").strip()

    s3 = make_r2_client()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "cpu"
    print(f"[train_linh_100ep] Device={device} ({gpu_name}), epochs={epochs}", flush=True)

    work = Path("/tmp/rf_linh_100ep")
    if work.exists():
        shutil.rmtree(work)
    raw_dir = work / "raw_wavs"
    clean_dir = work / "clean_wavs"
    arrow_dir = work / "arrow_ds"
    ckpt_dir = work / "checkpoints"
    export_dir = work / "export"
    for d in (raw_dir, clean_dir, arrow_dir, ckpt_dir, export_dir):
        d.mkdir(parents=True, exist_ok=True)

    upload_status(
        s3,
        bucket,
        model_out_prefix,
        {
            "state": "preparing",
            "version": f"v4-linh-{epochs}ep",
            "voiceId": "linh",
            "speakerName": "Bùi Khánh Linh",
            "gpu": gpu_name,
            "epochs": epochs,
            "datasetPrefix": dataset_prefix,
        },
    )

    # 1. Pull Khánh Linh's manifest & WAVs from R2
    manifest_obj = s3.get_object(Bucket=bucket, Key=f"{dataset_prefix}/dataset_manifest.json")
    manifest = json.loads(manifest_obj["Body"].read().decode("utf-8"))
    takes = manifest.get("takes", [])
    print(f"[1/5] Loaded manifest: {len(takes)} takes ({manifest.get('totalDurationHours')}h)", flush=True)

    def _download_and_clean(take: dict):
        pid = take["promptId"]
        r2_key = take["r2Key"]
        raw_p = raw_dir / f"{pid}.wav"
        clean_p = clean_dir / f"{pid}.wav"
        s3.download_file(bucket, r2_key, str(raw_p))
        dur = clean_master_audio(raw_p, clean_p)
        norm_text = normalize_bilingual_tts_text(take.get("text", ""))
        cps = len(norm_text) / max(0.5, dur)
        if take.get("clipped") or dur < 1.8 or dur > 24.0 or cps < 5.5 or cps > 35.0:
            return None
        return {
            "promptId": pid,
            "category": take.get("category", "bilingual_stem"),
            "wav_path": str(clean_p),
            "text": norm_text,
            "duration": dur,
        }

    items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for res in pool.map(_download_and_clean, takes):
            if res is not None:
                items.append(res)

    clean_minutes = round(sum(x["duration"] for x in items) / 60.0, 2)
    print(f"[2/5] Acoustic gate passed: {len(items)}/{len(takes)} clean clips ({clean_minutes} min)", flush=True)
    if not items:
        raise RuntimeError("No clean clips passed acoustic gate for Khánh Linh!")

    anchor_item = (
        next((x for x in items if x["category"] == "bilingual_stem" and 4.5 <= x["duration"] <= 11.5), None)
        or next((x for x in items if 4.5 <= x["duration"] <= 12.5), None)
        or items[0]
    )
    anchor_wav24_path = Path(anchor_item["wav_path"])
    anchor_norm_text = anchor_item["text"]

    # 2. Download Nhật Minh's 265-epoch bilingual base checkpoint + vocab.txt from R2
    # so Khánh Linh inherits converged Vietnamese+English pronunciation while adapting speaker timbre.
    base_dir = work / "minh_base"
    base_dir.mkdir(parents=True, exist_ok=True)
    base_ckpt_path = base_dir / "model_ema.safetensors"
    r2_vocab_path = base_dir / "vocab.txt"
    minh_base_url = os.environ.get("MINH_BASE_MODEL_URL", "https://media.trinhnhatminh.id.vn/voice-model/model_ema.safetensors").strip()
    minh_vocab_url = os.environ.get("MINH_BASE_VOCAB_URL", "https://media.trinhnhatminh.id.vn/voice-model/vocab.txt").strip()
    urllib.request.urlretrieve(minh_base_url, str(base_ckpt_path))
    urllib.request.urlretrieve(minh_vocab_url, str(r2_vocab_path))
    vocab_char_map, vocab_size = get_tokenizer(str(r2_vocab_path), "custom")

    # 3. Build Arrow dataset + durations
    print("[3/5] Tokenizing & building Arrow dataset...", flush=True)
    random.seed(20261213)
    random.shuffle(items)
    durations = [x["duration"] for x in items]
    with ArrowWriter(path=str(arrow_dir / "raw.arrow")) as writer:
        for it in items:
            pinyin_tokens = convert_char_to_pinyin([it["text"]], polyphone=True)[0]
            writer.write({"audio_path": it["wav_path"], "text": pinyin_tokens, "duration": it["duration"]})
        writer.finalize()
    (arrow_dir / "duration.json").write_text(json.dumps({"duration": durations}), encoding="utf-8")

    # 4. Initialize F5-TTS CFM + DiT & load ViVoice base weights
    mel_spec_kwargs = dict(
        n_fft=N_FFT,
        hop_length=HOP_LENGTH,
        win_length=WIN_LENGTH,
        n_mel_channels=N_MEL,
        target_sample_rate=TARGET_SR,
        mel_spec_type=MEL_SPEC_TYPE,
    )
    model = CFM(
        transformer=DiT(**F5TTS_BASE_CFG, text_num_embeds=vocab_size, mel_dim=N_MEL),
        mel_spec_kwargs=mel_spec_kwargs,
        vocab_char_map=vocab_char_map,
    )

    # Trainer treats any top-level step or update as a training resume.
    # Transfer only the EMA weights from Nhật Minh's 265-epoch checkpoint so it starts with a fresh optimizer and schedule.
    ema_sd = load_file(str(base_ckpt_path), device="cpu")
    torch.save(
        {"ema_model_state_dict": ema_sd},
        ckpt_dir / "pretrained_minh_265ep.pt",
    )
    del ema_sd
    Path(base_ckpt_path).unlink()

    updates_per_epoch = max(1, math.ceil(len(items) / 8))
    est_total_updates = updates_per_epoch * epochs
    save_per_updates = max(updates_per_epoch * 20, 200)

    upload_status(
        s3,
        bucket,
        model_out_prefix,
        {
            "state": "training",
            "version": f"v4-linh-{epochs}ep",
            "voiceId": "linh",
            "speakerName": "Bùi Khánh Linh",
            "gpu": gpu_name,
            "cleanClips": len(items),
            "cleanMinutes": clean_minutes,
            "epochs": epochs,
            "estimatedTotalUpdates": est_total_updates,
        },
    )

    stop_hb = threading.Event()

    def _heartbeat():
        while not stop_hb.wait(30.0):
            ckpts = sorted(ckpt_dir.glob("model_*.pt"))
            latest_upd = 0
            for cp in ckpts:
                d = "".join(filter(str.isdigit, cp.stem))
                if d:
                    latest_upd = max(latest_upd, int(d))
            upload_status(
                s3,
                bucket,
                model_out_prefix,
                {
                    "state": "training",
                    "version": f"v4-linh-{epochs}ep",
                    "voiceId": "linh",
                    "speakerName": "Bùi Khánh Linh",
                    "gpu": gpu_name,
                    "cleanClips": len(items),
                    "cleanMinutes": clean_minutes,
                    "epochs": epochs,
                    "latestSavedUpdate": latest_upd,
                    "estimatedTotalUpdates": est_total_updates,
                    "elapsedMinutes": round((time.time() - t0) / 60.0, 2),
                },
            )

    threading.Thread(target=_heartbeat, daemon=True).start()

    print(f"[4/5] Training Khánh Linh 100 epochs (~{est_total_updates} updates)...", flush=True)
    trainer = Trainer(
        model,
        epochs=epochs,
        learning_rate=1.5e-5,
        num_warmup_updates=min(120, max(20, est_total_updates // 12)),
        save_per_updates=save_per_updates,
        # Cloud Run charges this in-memory filesystem against the task's RAM.
        # Trainer still saves model_last.pt periodically and at the end.
        keep_last_n_checkpoints=0,
        checkpoint_path=str(ckpt_dir),
        batch_size_per_gpu=6400,
        batch_size_type="frame",
        max_samples=16,
        grad_accumulation_steps=1,
        max_grad_norm=1.0,
        logger=None,
        accelerate_kwargs={"mixed_precision": "bf16" if device == "cuda" else "no"},
        bnb_optimizer=False,
        mel_spec_type=MEL_SPEC_TYPE,
        is_local_vocoder=False,
        local_vocoder_path="",
    )

    hf_ds = ArrowDataset.from_file(str(arrow_dir / "raw.arrow"))
    train_dataset = CustomDataset(
        hf_ds,
        durations=durations,
        preprocessed_mel=False,
        **mel_spec_kwargs,
    )
    trainer.train(train_dataset, num_workers=2, resumable_with_seed=20261213)
    stop_hb.set()
    del trainer, model
    if device == "cuda":
        torch.cuda.empty_cache()

    # 5. Export model_ema.safetensors + 5 samples + Upload to R2 (`voice-models/linh/`) + Hot-reload GPU!
    print("[5/5] Exporting Khánh Linh model_ema.safetensors & synthesizing 5 samples...", flush=True)
    final_ckpt_path = ckpt_dir / "model_last.pt"
    if not final_ckpt_path.exists():
        saved_models = sorted(
            ckpt_dir.glob("model_*.pt"),
            key=lambda p: int("".join(filter(str.isdigit, p.stem)) or "0"),
        )
        final_ckpt_path = saved_models[-1]

    trained_raw = torch.load(final_ckpt_path, map_location="cpu", weights_only=False)
    trained_ema = trained_raw.get("ema_model_state_dict") or trained_raw.get("model_state_dict") or trained_raw
    fp16_state = {
        k: (v.detach().half().contiguous() if torch.is_floating_point(v) else v.detach().contiguous())
        for k, v in trained_ema.items()
        if isinstance(v, torch.Tensor)
        and k
        not in (
            "initted",
            "step",
            "update",
            "ema_model.mel_spec.mel_stft.mel_scale.fb",
            "ema_model.mel_spec.mel_stft.spectrogram.window",
        )
    }

    safetensors_path = export_dir / "model_ema.safetensors"
    save_file(fp16_state, str(safetensors_path))
    shutil.copy2(r2_vocab_path, export_dir / "vocab.txt")
    shutil.copy2(anchor_wav24_path, export_dir / "ref_anchor.wav")
    (export_dir / "ref_anchor.txt").write_text(anchor_norm_text, encoding="utf-8")

    vocoder = load_vocoder(vocoder_name="vocos", is_local=False, device=device)
    infer_ema = load_model(
        DiT,
        F5TTS_BASE_CFG,
        str(safetensors_path),
        mel_spec_type="vocos",
        vocab_file=str(export_dir / "vocab.txt"),
        device=device,
    )
    ref_audio_proc, ref_text_proc = preprocess_ref_audio_text(
        str(export_dir / "ref_anchor.wav"),
        anchor_norm_text,
    )

    demo_prompts = {
        "sample_vi_lecture.mp3": "Chào mừng các bạn đến với không gian học tập số của CLB SoDiTEC, nơi mỗi bài giảng bảng trắng đều giúp hiểu sâu bản chất.",
        "sample_bilingual_stem.mp3": "Trong kiến trúc Distributed Systems và Deep Learning, việc kết hợp Dynamic Programming giúp tối ưu cả Latency lẫn hiệu suất.",
        "sample_en_academic.mp3": "Welcome to SoDiTEC digital learning platform, where interactive Socratic dialogue empowers over 1000 students.",
        "sample_fein_socratic.mp3": "Mình là Fein, trợ lý AI đồng hành cùng bạn trên SoDiTEC! Bạn muốn mình giải thích phương trình ax + b = 0 ngay trên bảng trắng nhé?",
        "sample_special_math.mp3": "Trong học phần MI1144E với 1000 sinh viên, ta xét phương trình ax + b = 0 và hai nghiệm x1, x2.",
    }

    sample_urls: dict[str, str] = {}
    public_base = os.environ.get("R2_PUBLIC_BASE_URL", "https://media.trinhnhatminh.id.vn").rstrip("/")
    for fname, raw_prompt in demo_prompts.items():
        norm_p = normalize_bilingual_tts_text(raw_prompt)
        wav_out, sr_out, _ = infer_process(
            ref_audio_proc,
            ref_text_proc,
            norm_p,
            infer_ema,
            vocoder,
            mel_spec_type="vocos",
            target_rms=0.08,
            speed=1.0,
            nfe_step=32,
            device=device,
        )
        mp3_bytes = wav_to_mp3_bytes(wav_out, sr_out)
        s3.put_object(
            Bucket=bucket,
            Key=f"{model_out_prefix}/samples/{fname}",
            Body=mp3_bytes,
            ContentType="audio/mpeg",
            CacheControl="no-cache",
        )
        sample_urls[fname] = f"{public_base}/{model_out_prefix}/samples/{fname}"

    for fname in ("model_ema.safetensors", "vocab.txt", "ref_anchor.wav", "ref_anchor.txt"):
        ctype = (
            "audio/wav"
            if fname.endswith(".wav")
            else "text/plain; charset=utf-8"
            if fname.endswith(".txt")
            else "application/octet-stream"
        )
        s3.upload_file(
            str(export_dir / fname),
            bucket,
            f"{model_out_prefix}/{fname}",
            ExtraArgs={"ContentType": ctype, "CacheControl": "no-cache"},
        )
        print(f"Uploaded -> r2://{bucket}/{model_out_prefix}/{fname}", flush=True)

    if live_service_url:
        try:
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(
                f"{live_service_url}/v1/reload?voice_id=linh",
                data=b"{}",
                method="POST",
                headers=headers,
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                print(f"Hot-reloaded Khánh Linh on live GPU ({resp.status}): {resp.read().decode('utf-8', 'ignore')}", flush=True)
        except Exception as exc:
            print(f"[reload-note] Live service idle/scaling, next cold start will load Khánh Linh automatically: {exc}", flush=True)

    elapsed = round(time.time() - t0, 1)
    done_meta = {
        "state": "completed",
        "version": f"v4-linh-{epochs}ep",
        "voiceId": "linh",
        "speakerName": "Bùi Khánh Linh",
        "gpu": gpu_name,
        "cleanClips": len(items),
        "cleanMinutes": clean_minutes,
        "epochs": epochs,
        "elapsedSec": elapsed,
        "elapsedMinutes": round(elapsed / 60.0, 2),
        "modelPrefix": model_out_prefix,
        "samples": sample_urls,
    }
    upload_status(s3, bucket, model_out_prefix, done_meta)
    print(f"[SUCCESS] Completed Khánh Linh {epochs} epochs in {elapsed/60:.2f} minutes!", flush=True)


if __name__ == "__main__":
    main()
