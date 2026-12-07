"""
SoDiTEC · RoleFlip — Autonomous Cloud Run GPU Fine-Tuning Job (`train_v1.py`)
Trains Bilingual Vietnamese-English F5-TTS (`F5TTS_Base` initialized from 6,000h `hynt/F5-TTS-Vietnamese-ViVoice`)
on an immutable Cloudflare R2 dataset snapshot (`voice-dataset-snapshots/v1-preview/`),
completely isolated from live `/teacher/voice-studio` recordings!
"""

import concurrent.futures
import json
import os
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import boto3
import numpy as np
import pyloudnorm as pyln
import soundfile as sf
import torch
import torchaudio
import warnings
from datasets import Dataset as ArrowDataset
from datasets.arrow_writer import ArrowWriter
from huggingface_hub import hf_hub_download
from safetensors.torch import save_file

from f5_tts.infer.utils_infer import infer_process, load_model, load_vocoder, preprocess_ref_audio_text
from f5_tts.model import CFM, DiT, Trainer
from f5_tts.model.dataset import CustomDataset
from f5_tts.model.utils import convert_char_to_pinyin, get_tokenizer

warnings.filterwarnings("ignore", category=UserWarning)

from text_norm import normalize_bilingual_tts_text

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


def upload_status(s3, bucket: str, out_prefix: str, payload: dict) -> None:
    payload = {**payload, "updatedAt": datetime.now(timezone.utc).isoformat()}
    try:
        s3.put_object(
            Bucket=bucket,
            Key=f"{out_prefix}/training_status.json",
            Body=json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8"),
            ContentType="application/json; charset=utf-8",
            CacheControl="no-store",
        )
    except Exception as exc:
        print(f"[status-warn] {exc}", flush=True)


def wav_to_mp3_bytes(wav: np.ndarray, sr: int = TARGET_SR) -> bytes:
    pcm16 = (np.clip(wav, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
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
            "-ac",
            "1",
            "-b:a",
            "128k",
            "-write_xing",
            "0",
            "-id3v2_version",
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


def main() -> None:
    t0 = time.time()
    bucket = os.environ.get("R2_BUCKET_NAME", "roleflip-media").strip()
    snapshot_prefix = os.environ.get("DATASET_SNAPSHOT_PREFIX", "voice-dataset-snapshots/v1-preview").strip("/")
    model_out_prefix = os.environ.get("MODEL_OUT_PREFIX", "voice-model-v1-preview").strip("/")
    promote_to_live = os.environ.get("PROMOTE_TO_LIVE_MODEL", "1").strip() == "1"
    epochs = int(os.environ.get("TRAIN_EPOCHS", "100"))
    learning_rate = float(os.environ.get("TRAIN_LR", "5e-5"))
    batch_frames = int(os.environ.get("BATCH_SIZE_FRAMES", "6400"))

    work_dir = Path("/tmp/roleflip_train")
    if work_dir.exists():
        shutil.rmtree(work_dir)
    raw_dir = work_dir / "raw"
    wav24_dir = work_dir / "wavs_24k"
    arrow_dir = work_dir / "arrow_dataset"
    ckpt_dir = work_dir / "ckpts"
    base_dir = work_dir / "base_6000h"
    export_dir = work_dir / "export"
    for d in (raw_dir / "wavs", wav24_dir, arrow_dir, ckpt_dir, base_dir, export_dir):
        d.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"
    print(f"[RoleFlip Train v1] Device={device} ({gpu_name}) | Snapshot={snapshot_prefix} | Epochs={epochs}", flush=True)

    s3 = make_r2_client()
    upload_status(
        s3,
        bucket,
        model_out_prefix,
        {
            "state": "downloading_snapshot",
            "gpu": gpu_name,
            "snapshotPrefix": snapshot_prefix,
            "epochs": epochs,
            "elapsedSec": round(time.time() - t0, 1),
        },
    )

    # 1. Download frozen snapshot from Cloudflare R2 (100% isolated from live /teacher/voice-studio)
    manifest_path = raw_dir / "dataset_manifest.json"
    s3.download_file(bucket, f"{snapshot_prefix}/dataset_manifest.json", str(manifest_path))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    takes = manifest.get("takes", [])
    print(f"[1/5] Downloading {len(takes)} frozen Maono PD200X WAV clips from R2...", flush=True)

    def _dl_take(t: dict) -> None:
        pid = t["promptId"]
        out_p = raw_dir / "wavs" / f"{pid}.wav"
        s3.download_file(bucket, t["r2Key"], str(out_p))

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(_dl_take, takes))

    # 2. Loudness Normalize (-20 LUFS EBU R128) + Resample 48kHz -> 24kHz (preserving raw Maono PD200X crisp highs)
    print("[2/5] Mastering audio (-20 LUFS, -1.5 dBFS ceiling, 48kHz -> 24kHz) & building Arrow dataset...", flush=True)
    meter48 = pyln.Meter(48000)
    resamplers: dict[int, torchaudio.transforms.Resample] = {}

    processed_items: list[tuple[str, str, float]] = []
    anchor_id = manifest.get("anchorPromptId") or takes[0]["promptId"]
    anchor_wav24_path: Path | None = None
    anchor_norm_text: str = ""

    for idx, t in enumerate(takes):
        pid = t["promptId"]
        in_wav = raw_dir / "wavs" / f"{pid}.wav"
        if not in_wav.exists():
            continue
        wav_np, sr = sf.read(str(in_wav), dtype="float32")
        if wav_np.ndim > 1:
            wav_np = wav_np.mean(axis=1)
        dur = len(wav_np) / float(sr)
        if dur < 1.2 or dur > 25.0:
            continue

        try:
            meter = meter48 if sr == 48000 else pyln.Meter(sr)
            loudness = meter.integrated_loudness(wav_np)
            if np.isfinite(loudness):
                wav_np = pyln.normalize.loudness(wav_np, loudness, -20.0)
        except Exception:
            pass

        peak = float(np.max(np.abs(wav_np))) if len(wav_np) else 0.0
        if peak > 0.84:
            wav_np = wav_np * (0.84 / peak)

        wav_t = torch.from_numpy(wav_np).float().unsqueeze(0)
        if sr != TARGET_SR:
            if sr not in resamplers:
                resamplers[sr] = torchaudio.transforms.Resample(sr, TARGET_SR)
            wav_t = resamplers[sr](wav_t)
        wav24 = wav_t.squeeze(0).numpy()
        dur24 = round(len(wav24) / float(TARGET_SR), 4)

        out_wav = wav24_dir / f"utt_{idx + 1:05d}_{pid}.wav"
        sf.write(str(out_wav), wav24, TARGET_SR, subtype="PCM_16")

        norm_txt = normalize_bilingual_tts_text(t["text"])
        processed_items.append((str(out_wav), norm_txt, dur24))

        if pid == anchor_id or anchor_wav24_path is None:
            anchor_wav24_path = out_wav
            anchor_norm_text = norm_txt

    assert len(processed_items) >= 20, f"Too few valid utterances ({len(processed_items)})!"
    assert anchor_wav24_path is not None

    raw_texts = [x[1] for x in processed_items]
    conv_texts = convert_char_to_pinyin(raw_texts, polyphone=True)
    durations = [x[2] for x in processed_items]

    with ArrowWriter(path=str(arrow_dir / "raw.arrow")) as writer:
        for (audio_path, _, dur), conv_txt in zip(processed_items, conv_texts):
            writer.write({"audio_path": audio_path, "text": conv_txt, "duration": dur})
        writer.finalize()

    (arrow_dir / "duration.json").write_text(json.dumps({"duration": durations}), encoding="utf-8")
    total_hours = sum(durations) / 3600.0
    print(f"Prepared {len(processed_items)} clean clips ({sum(durations)/60:.2f} min = {total_hours:.3f} h).", flush=True)

    # 3. Download 6,000-hour Vietnamese + English base model (`hynt/F5-TTS-Vietnamese-ViVoice`)
    upload_status(
        s3,
        bucket,
        model_out_prefix,
        {
            "state": "downloading_base_6000h",
            "gpu": gpu_name,
            "cleanClips": len(processed_items),
            "cleanMinutes": round(sum(durations) / 60.0, 2),
            "epochs": epochs,
            "elapsedSec": round(time.time() - t0, 1),
        },
    )
    print("[3/5] Downloading 6,000-hour pretrained F5-TTS checkpoint (model_last_6000h.pt + config_6000h.json)...", flush=True)
    raw_ckpt_file = hf_hub_download(
        repo_id="hynt/F5-TTS-Vietnamese-ViVoice",
        filename="model_last_6000h.pt",
        local_dir=str(base_dir),
    )
    raw_vocab_file = hf_hub_download(
        repo_id="hynt/F5-TTS-Vietnamese-ViVoice",
        filename="config_6000h.json",
        local_dir=str(base_dir),
    )
    vocab_txt_path = arrow_dir / "vocab.txt"
    shutil.copy2(raw_vocab_file, vocab_txt_path)

    # Save clean `pretrained_f5_vi_6000h.safetensors` so Trainer loads 6000h EMA weights and starts cleanly at update=0!
    print("Preparing clean pretrained_f5_vi_6000h.safetensors starting at update=0...", flush=True)
    loaded_base = torch.load(raw_ckpt_file, map_location="cpu", weights_only=False)
    ema_sd = loaded_base.get("ema_model_state_dict") or loaded_base
    clean_pretrain_sd = {
        k: (torch.tensor(0, dtype=v.dtype) if k == "step" else v.detach().contiguous())
        for k, v in ema_sd.items()
        if isinstance(v, torch.Tensor)
        and k
        not in (
            "ema_model.mel_spec.mel_stft.mel_scale.fb",
            "ema_model.mel_spec.mel_stft.spectrogram.window",
        )
    }
    save_file(clean_pretrain_sd, str(ckpt_dir / "pretrained_f5_vi_6000h.safetensors"))
    del loaded_base, ema_sd, clean_pretrain_sd

    # 4. Full-Weight bf16 Fine-Tuning on NVIDIA L4 GPU
    vocab_char_map, vocab_size = get_tokenizer(str(vocab_txt_path), "custom")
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

    est_batches_per_epoch = max(1, int((sum(durations) * TARGET_SR / HOP_LENGTH) / batch_frames))
    est_total_updates = est_batches_per_epoch * epochs
    warmup_updates = min(400, max(100, int(est_total_updates * 0.1)))
    print(
        f"[4/5] Starting Full Fine-Tuning: vocab={vocab_size}, epochs={epochs}, "
        f"~{est_batches_per_epoch} steps/epoch (~{est_total_updates} total updates, warmup={warmup_updates})...",
        flush=True,
    )

    stop_hb = threading.Event()

    def _heartbeat_loop() -> None:
        while not stop_hb.wait(25.0):
            ckpts = sorted(
                [p for p in ckpt_dir.glob("model_*.pt") if p.name != "model_last.pt"],
                key=lambda p: int("".join(filter(str.isdigit, p.stem)) or "0"),
            )
            latest_upd = int("".join(filter(str.isdigit, ckpts[-1].stem)) or "0") if ckpts else 0
            upload_status(
                s3,
                bucket,
                model_out_prefix,
                {
                    "state": "training",
                    "gpu": gpu_name,
                    "cleanClips": len(processed_items),
                    "cleanMinutes": round(sum(durations) / 60.0, 2),
                    "epochs": epochs,
                    "latestSavedUpdate": latest_upd,
                    "estimatedTotalUpdates": est_total_updates,
                    "elapsedSec": round(time.time() - t0, 1),
                },
            )

    hb_thread = threading.Thread(target=_heartbeat_loop, daemon=True)
    hb_thread.start()
    upload_status(
        s3,
        bucket,
        model_out_prefix,
        {
            "state": "training",
            "gpu": gpu_name,
            "cleanClips": len(processed_items),
            "cleanMinutes": round(sum(durations) / 60.0, 2),
            "epochs": epochs,
            "latestSavedUpdate": 0,
            "estimatedTotalUpdates": est_total_updates,
            "elapsedSec": round(time.time() - t0, 1),
        },
    )

    trainer = Trainer(
        model,
        epochs=epochs,
        learning_rate=learning_rate,
        num_warmup_updates=warmup_updates,
        save_per_updates=max(250, est_total_updates // 4),
        keep_last_n_checkpoints=2,
        checkpoint_path=str(ckpt_dir),
        batch_size_per_gpu=batch_frames,
        batch_size_type="frame",
        max_samples=32,
        grad_accumulation_steps=1,
        max_grad_norm=1.0,
        logger=None,
        log_samples=False,
        last_per_updates=200,
        accelerate_kwargs={"mixed_precision": "bf16" if device == "cuda" else "no"},
        ema_kwargs={"beta": 0.9985},
    )

    hf_ds = ArrowDataset.from_file(str(arrow_dir / "raw.arrow"))
    train_dataset = CustomDataset(
        hf_ds,
        durations=durations,
        preprocessed_mel=False,
        **mel_spec_kwargs,
    )
    _sample0 = train_dataset[0]
    print(f"Verified CustomDataset[0] mel shape={tuple(_sample0['mel_spec'].shape)}", flush=True)
    trainer.train(train_dataset, num_workers=2, resumable_with_seed=666)
    stop_hb.set()

    # 5. Export half-precision EMA safetensors + Synthesize 4 real test samples + Upload to Cloudflare R2
    print("[5/5] Exporting model_ema.safetensors & synthesizing 4 bilingual verification samples...", flush=True)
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
    shutil.copy2(vocab_txt_path, export_dir / "vocab.txt")
    shutil.copy2(anchor_wav24_path, export_dir / "ref_anchor.wav")
    (export_dir / "ref_anchor.txt").write_text(anchor_norm_text, encoding="utf-8")

    # Synthesize 4 real audio samples across the 4 bilingual pillars so the teacher can audition v1 immediately!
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
        "sample_vi_lecture.mp3": "Chào mừng các bạn sinh viên đến với bài giảng đại số tuyến tính hôm nay, nơi chúng ta khám phá ý nghĩa hình học sâu sắc của phép biến đổi ma trận.",
        "sample_bilingual_stem.mp3": "Trong kỹ thuật Dynamic Programming và Gradient Descent, việc kiểm soát Learning Rate giúp thuật toán hội tụ nhanh về Global Minimum mà không bị tràn bộ nhớ.",
        "sample_en_academic.mp3": "When analyzing asymptotic time complexity, binary search reduces the search space by half at every single iteration, achieving logarithmic efficiency.",
        "sample_fein_socratic.mp3": "Ý tưởng của bạn khá hợp lý rồi đấy! Nhưng nếu ma trận hệ số có định thức bằng không thì phép nghịch đảo Matrix Inverse sẽ gặp vấn đề gì nhỉ?",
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
            speed=1.0,
            nfe_step=24,
            device=device,
        )
        mp3_bytes = wav_to_mp3_bytes(wav_out, sr_out)
        r2_sample_key = f"{model_out_prefix}/samples/{fname}"
        s3.put_object(
            Bucket=bucket,
            Key=r2_sample_key,
            Body=mp3_bytes,
            ContentType="audio/mpeg",
            CacheControl="no-cache",
        )
        sample_urls[fname] = f"{public_base}/{r2_sample_key}"
        print(f"Synthesized & uploaded sample -> {sample_urls[fname]}", flush=True)

    target_prefixes = [model_out_prefix]
    if promote_to_live and "voice-model" not in target_prefixes:
        target_prefixes.append("voice-model")

    for pref in target_prefixes:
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
                f"{pref}/{fname}",
                ExtraArgs={"ContentType": ctype, "CacheControl": "no-cache"},
            )
            print(f"Uploaded -> r2://{bucket}/{pref}/{fname}", flush=True)

    elapsed = round(time.time() - t0, 1)
    done_meta = {
        "state": "completed",
        "version": "v1-preview",
        "gpu": gpu_name,
        "snapshotPrefix": snapshot_prefix,
        "cleanClips": len(processed_items),
        "cleanMinutes": round(sum(durations) / 60.0, 2),
        "epochs": epochs,
        "elapsedSec": elapsed,
        "elapsedMinutes": round(elapsed / 60.0, 2),
        "modelPrefix": model_out_prefix,
        "promotedToLive": promote_to_live,
        "samples": sample_urls,
    }
    upload_status(s3, bucket, model_out_prefix, done_meta)
    if promote_to_live:
        upload_status(s3, bucket, "voice-model", done_meta)
    print(f"[SUCCESS] Completed v1-preview training & export in {elapsed/60:.2f} minutes!", flush=True)


if __name__ == "__main__":
    main()
