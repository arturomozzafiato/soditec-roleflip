"""
SoDiTEC · RoleFlip — Stage-2 (+100 Epochs) Bilingual-Boosted Fine-Tuning (`train_v2.py`)
Continues training directly from the user's trained `v1-preview` checkpoint (`voice-model-v1-preview/model_ema.safetensors`)
for +100 additional epochs (cumulative 200 epochs) across ALL recorded data (454+ clips, >63 minutes),
with targeted Bilingual STEM & Socratic Fein curriculum upweighting.
"""

import concurrent.futures
import json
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


def upload_status(s3, bucket: str, prefixes: list[str], payload: dict) -> None:
    payload = {**payload, "updatedAt": datetime.now(timezone.utc).isoformat()}
    body_bytes = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    for pref in prefixes:
        try:
            s3.put_object(
                Bucket=bucket,
                Key=f"{pref}/training_status.json",
                Body=body_bytes,
                ContentType="application/json; charset=utf-8",
                CacheControl="no-store",
            )
        except Exception as exc:
            print(f"[status-warn] {pref}: {exc}", flush=True)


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
    snapshot_prefix = os.environ.get("DATASET_SNAPSHOT_PREFIX", "voice-dataset-snapshots/v2-bilingual").strip("/")
    base_v1_prefix = os.environ.get("BASE_V1_MODEL_PREFIX", "voice-model-v1-preview").strip("/")
    model_out_prefix = os.environ.get("MODEL_OUT_PREFIX", "voice-model-v2").strip("/")
    epochs = int(os.environ.get("TRAIN_EPOCHS", "100"))
    learning_rate = float(os.environ.get("TRAIN_LR", "3.5e-5"))
    batch_frames = int(os.environ.get("BATCH_SIZE_FRAMES", "9600"))
    live_service_url = os.environ.get("CUSTOM_TTS_SERVICE_URL", "https://roleflip-voice-2xdvhaiuxq-as.a.run.app").rstrip("/")

    status_prefixes = [model_out_prefix, "voice-model-v1-preview", "voice-model"]

    work_dir = Path("/tmp/roleflip_train_v2")
    if work_dir.exists():
        shutil.rmtree(work_dir)
    raw_dir = work_dir / "raw"
    wav24_dir = work_dir / "wavs_24k"
    arrow_dir = work_dir / "arrow_dataset"
    ckpt_dir = work_dir / "ckpts"
    base_dir = work_dir / "base_v1"
    export_dir = work_dir / "export"
    for d in (raw_dir / "wavs", wav24_dir, arrow_dir, ckpt_dir, base_dir, export_dir):
        d.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"
    print(
        f"[RoleFlip Train v2 (+100 Epochs Bilingual Boost)] Device={device} ({gpu_name}) | "
        f"Snapshot={snapshot_prefix} | Base={base_v1_prefix} | Epochs=+{epochs}",
        flush=True,
    )

    # Pre-verify Vocos vocoder
    _voc = load_vocoder(vocoder_name="vocos", is_local=False, device="cpu")
    del _voc

    s3 = make_r2_client()
    upload_status(
        s3,
        bucket,
        status_prefixes,
        {
            "state": "downloading_snapshot",
            "version": "v2-bilingual-200ep",
            "gpu": gpu_name,
            "snapshotPrefix": snapshot_prefix,
            "epochs": epochs,
            "elapsedSec": round(time.time() - t0, 1),
        },
    )

    # 1. Download frozen v2 snapshot (454+ clips) from R2
    manifest_path = raw_dir / "dataset_manifest.json"
    s3.download_file(bucket, f"{snapshot_prefix}/dataset_manifest.json", str(manifest_path))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    takes = manifest.get("takes", [])
    print(f"[1/5] Downloading {len(takes)} Maono PD200X WAV clips from {snapshot_prefix}...", flush=True)

    def _dl_take(t: dict) -> None:
        pid = t["promptId"]
        out_p = raw_dir / "wavs" / f"{pid}.wav"
        s3.download_file(bucket, t["r2Key"], str(out_p))

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(_dl_take, takes))

    # 2. Loudness Normalize (-20 LUFS) + Bilingual & Socratic Fein Curriculum Upweighting
    print("[2/5] Mastering audio (-20 LUFS) & applying Bilingual + Fein Socratic curriculum boost...", flush=True)
    meter48 = pyln.Meter(48000)
    resamplers: dict[int, torchaudio.transforms.Resample] = {}

    unique_items: list[tuple[str, str, float, str, float]] = []
    anchor_id = manifest.get("anchorPromptId") or takes[0]["promptId"]
    anchor_wav24_path: Path | None = None
    anchor_norm_text: str = ""

    for idx, t in enumerate(takes):
        pid = t["promptId"]
        cat = t.get("category", "bilingual_stem")
        peak_db = float(t.get("peakDb", -12.0))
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
        unique_items.append((str(out_wav), norm_txt, dur24, cat, peak_db))

        if pid == anchor_id or anchor_wav24_path is None:
            anchor_wav24_path = out_wav
            anchor_norm_text = norm_txt

    clean_unique_minutes = round(sum(x[2] for x in unique_items) / 60.0, 2)

    # Curriculum Upweighting:
    # - 100% of all unique clips included
    # - Extra pass on gold-standard `bilingual_stem` clips (-17 <= peakDb <= -3) so code-switching phonetics lock in razor-sharp
    # - Extra pass on `en_academic` (35% boost) and `fein_socratic` (2x boost) for natural English & Fein conversational warmth
    rng = random.Random(2026)
    training_rows: list[tuple[str, str, float]] = [(p, txt, d) for (p, txt, d, _, _) in unique_items]
    for p, txt, d, cat, pk in unique_items:
        if cat == "bilingual_stem" and -17.5 <= pk <= -2.5 and rng.random() < 0.35:
            training_rows.append((p, txt, d))
        elif cat == "en_academic" and rng.random() < 0.35:
            training_rows.append((p, txt, d))
        elif cat == "fein_socratic":
            training_rows.append((p, txt, d))
        elif cat == "special_notation":
            # 3x curriculum weight for numbers, course codes (MI1144E, MI1111), decimals & technical acronyms
            training_rows.append((p, txt, d))
            training_rows.append((p, txt, d))

    rng.shuffle(training_rows)

    raw_texts = [x[1] for x in training_rows]
    conv_texts = convert_char_to_pinyin(raw_texts, polyphone=True)
    durations = [x[2] for x in training_rows]

    with ArrowWriter(path=str(arrow_dir / "raw.arrow")) as writer:
        for (audio_path, _, dur), conv_txt in zip(training_rows, conv_texts):
            writer.write({"audio_path": audio_path, "text": conv_txt, "duration": dur})
        writer.finalize()

    (arrow_dir / "duration.json").write_text(json.dumps({"duration": durations}), encoding="utf-8")
    print(
        f"Prepared {len(unique_items)} unique clean clips ({clean_unique_minutes} min) -> "
        f"{len(training_rows)} bilingual-boosted training samples ({sum(durations)/60:.2f} weighted min/epoch).",
        flush=True,
    )

    # 3. Download ALREADY-TRAINED `v1-preview` checkpoint from R2 to continue +100 epochs!
    print(f"[3/5] Downloading previously trained {base_v1_prefix}/model_ema.safetensors + vocab.txt from R2...", flush=True)
    v1_safetensors = base_dir / "v1_model_ema.safetensors"
    vocab_txt_path = arrow_dir / "vocab.txt"
    s3.download_file(bucket, f"{base_v1_prefix}/model_ema.safetensors", str(v1_safetensors))
    s3.download_file(bucket, f"{base_v1_prefix}/vocab.txt", str(vocab_txt_path))

    v1_sd = load_file(str(v1_safetensors), device="cpu")
    resumed_ema_sd: dict[str, torch.Tensor] = {
        "initted": torch.tensor(True),
        "step": torch.tensor(0),
    }
    for k, v in v1_sd.items():
        if k in ("initted", "step", "update", "ema_model.mel_spec.mel_stft.mel_scale.fb", "ema_model.mel_spec.mel_stft.spectrogram.window"):
            continue
        full_key = k if k.startswith("ema_model.") else f"ema_model.{k}"
        resumed_ema_sd[full_key] = (v.float() if torch.is_floating_point(v) else v).detach().contiguous()

    save_file(resumed_ema_sd, str(ckpt_dir / "pretrained_v1_bilingual.safetensors"))
    del v1_sd, resumed_ema_sd
    print("Initialized Stage-2 weights cleanly from v1-preview (continuing +100 epochs -> 200 total epochs)!", flush=True)

    # 4. Run +100 Epochs Full-Weight bf16 Fine-Tuning on NVIDIA L4 GPU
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
    warmup_updates = min(250, max(80, int(est_total_updates * 0.06)))
    print(
        f"[4/5] Training +100 Epochs (Stage 2): batch_frames={batch_frames}, "
        f"~{est_batches_per_epoch} steps/epoch (~{est_total_updates} updates, lr={learning_rate})...",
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
                status_prefixes,
                {
                    "state": "training",
                    "version": "v2-bilingual-200ep",
                    "gpu": gpu_name,
                    "cleanClips": len(unique_items),
                    "cleanMinutes": clean_unique_minutes,
                    "epochs": epochs,
                    "cumulativeEpochs": 200,
                    "latestSavedUpdate": latest_upd,
                    "estimatedTotalUpdates": est_total_updates,
                    "elapsedSec": round(time.time() - t0, 1),
                },
            )

    threading.Thread(target=_heartbeat_loop, daemon=True).start()
    upload_status(
        s3,
        bucket,
        status_prefixes,
        {
            "state": "training",
            "version": "v2-bilingual-200ep",
            "gpu": gpu_name,
            "cleanClips": len(unique_items),
            "cleanMinutes": clean_unique_minutes,
            "epochs": epochs,
            "cumulativeEpochs": 200,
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
        save_per_updates=max(300, est_total_updates // 4),
        keep_last_n_checkpoints=2,
        checkpoint_path=str(ckpt_dir),
        batch_size_per_gpu=batch_frames,
        batch_size_type="frame",
        max_samples=40,
        grad_accumulation_steps=1,
        max_grad_norm=1.0,
        logger=None,
        log_samples=False,
        last_per_updates=250,
        accelerate_kwargs={"mixed_precision": "bf16" if device == "cuda" else "no"},
        ema_kwargs={"beta": 0.999},
    )

    hf_ds = ArrowDataset.from_file(str(arrow_dir / "raw.arrow"))
    train_dataset = CustomDataset(
        hf_ds,
        durations=durations,
        preprocessed_mel=False,
        **mel_spec_kwargs,
    )
    trainer.train(train_dataset, num_workers=2, resumable_with_seed=2026)
    stop_hb.set()

    # 5. Export v2 EMA safetensors + Synthesize 4 Bilingual & SoDiTEC Fein samples + Hot-Reload Live GPU Service
    print("[5/5] Exporting v2 (200-epoch cumulative) model_ema.safetensors & synthesizing verification samples...", flush=True)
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
    assert anchor_wav24_path is not None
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
        "sample_vi_lecture.mp3": "Chào mừng các bạn đến với không gian học tập số không giấy tờ của câu lạc bộ SoDiTEC, nơi mỗi bài giảng bảng trắng đều giúp tiết kiệm tài nguyên và hiểu sâu bản chất.",
        "sample_bilingual_stem.mp3": "Trong kiến trúc Distributed Systems và Deep Learning, việc kết hợp Dynamic Programming với Serverless Cloud giúp tối ưu cả Latency lẫn hiệu suất năng lượng xanh.",
        "sample_en_academic.mp3": "Welcome to SoDiTEC digital and green learning platform, where interactive Socratic dialogue empowers students to master complex algorithms effortlessly.",
        "sample_fein_socratic.mp3": "Mình là Fein, trợ lý đồng hành cùng bạn trên toàn bộ nền tảng SoDiTEC! Bạn muốn mình giải thích trực quan trên bảng trắng hay gợi mở từng bước cho bài toán này?",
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
        for spref in (model_out_prefix, "voice-model-v1-preview"):
            s3.put_object(
                Bucket=bucket,
                Key=f"{spref}/samples/{fname}",
                Body=mp3_bytes,
                ContentType="audio/mpeg",
                CacheControl="no-cache",
            )
        sample_urls[fname] = f"{public_base}/{model_out_prefix}/samples/{fname}"
        print(f"Synthesized & uploaded v2 sample -> {sample_urls[fname]}", flush=True)

    for pref in (model_out_prefix, "voice-model"):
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

    # Trigger hot-reload on live Serverless GPU service!
    if live_service_url:
        try:
            req = urllib.request.Request(
                f"{live_service_url}/v1/reload",
                data=b"{}",
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=90) as resp:
                print(f"Hot-reloaded live GPU service ({resp.status}): {resp.read().decode('utf-8', 'ignore')}", flush=True)
        except Exception as exc:
            print(f"[reload-note] Live service idle/scaling, next cold start will load v2 automatically: {exc}", flush=True)

    elapsed = round(time.time() - t0, 1)
    done_meta = {
        "state": "completed",
        "version": "v2-bilingual-200ep",
        "gpu": gpu_name,
        "snapshotPrefix": snapshot_prefix,
        "cleanClips": len(unique_items),
        "cleanMinutes": clean_unique_minutes,
        "epochs": epochs,
        "cumulativeEpochs": 200,
        "elapsedSec": elapsed,
        "elapsedMinutes": round(elapsed / 60.0, 2),
        "modelPrefix": model_out_prefix,
        "promotedToLive": True,
        "samples": sample_urls,
    }
    upload_status(s3, bucket, status_prefixes, done_meta)
    print(f"[SUCCESS] Completed v2 (+100 epochs -> 200 total epochs) in {elapsed/60:.2f} minutes!", flush=True)


if __name__ == "__main__":
    main()
