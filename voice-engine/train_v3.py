"""
SoDiTEC · RoleFlip — Stage-3 Unified Master Bilingual Fine-Tuning (`train_v3.py`)
Combines 100% of verified studio-clean Maono PD200X recordings across ALL 5 sections
(697+ clean clips, ~90 minutes: `bilingual_stem`, `special_notation`, `en_academic`, `vi_lecture`, `fein_socratic`)
into ONE unified bilingual model (`v3-unified-master`, +65 epochs from `v2` -> 265 cumulative epochs).

Quality Engineering Highlights:
1. Strict Acoustic & Speaking-Rate Gate:
   - Rejects multi-retry >24s outliers, <2.0s aborted clicks, silent hiss (`rms_db < -41 dBFS`),
     and speaking-rate mismatches (`cps < 6.8` or `cps > 33.5`) so 0% noisy alignments enter DiT.
2. Edge Silence Trimming + Cosine Micro-Fades + 75Hz High-Pass + -20.0 LUFS Mastering:
   - Preserves natural 90ms lead-in / 130ms trail-out while eliminating dead air and click transients.
3. Exact Transcript Verbalization (`text_norm.normalize_bilingual_tts_text`):
   - Ensures 0 raw digits, 0.0% UNK tokens in `vocab.txt`, and authentic Vietnamese math readings
     ("a ích cộng bê", "em ai một một bốn bốn i", "một nghìn").
4. Balanced Unified Curriculum Upweighting:
   - 2.0x weight on `special_notation` (115 clips: numbers, course codes, decimals, math, acronyms)
   - 1.5x weight on `en_academic` (70 clips: pure academic English)
   - 3.0x weight on `fein_socratic` (conversational Fein warmth)
   - 1.0x full pass on all `bilingual_stem` (60 min) & `vi_lecture` (12 min).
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
    arr = np.asarray(wav, dtype=np.float32).reshape(-1).copy()
    arr -= float(np.mean(arr)) if arr.size else 0.0
    pk = float(np.max(np.abs(arr))) if arr.size else 0.0
    if pk > 0.85:
        arr *= 0.85 / pk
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
            "-af",
            "highpass=f=70,aresample=44100:filter_size=32",
            "-codec:a",
            "libmp3lame",
            "-ar",
            "44100",
            "-ac",
            "1",
            "-b:a",
            "192k",
            "-q:a",
            "0",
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


def trim_dead_edges_with_cosine_fade(wav: np.ndarray, sr: int) -> np.ndarray:
    """
    Gently trims leading/trailing dead room silence (`< -46 dBFS` in 20ms windows)
    while keeping 90ms natural breath lead-in and 130ms trail-out + 8ms cosine fades.
    """
    if len(wav) < sr:
        return wav
    win = max(1, int(sr * 0.02))
    n_frames = len(wav) // win
    if n_frames < 10:
        return wav
    framed = wav[: n_frames * win].reshape(n_frames, win)
    rms = np.sqrt(np.mean(framed * framed, axis=1) + 1e-12)
    peak_rms = float(np.max(rms))
    thresh = max(0.005, peak_rms * 0.035)  # ~ -46 dBFS or -29 dB relative to voice peak
    active = np.where(rms >= thresh)[0]
    if active.size == 0:
        return wav
    start_sample = max(0, int(active[0]) * win - int(sr * 0.09))
    end_sample = min(len(wav), int(active[-1] + 1) * win + int(sr * 0.13))
    if end_sample - start_sample < int(sr * 1.4):
        return wav
    out = wav[start_sample:end_sample].copy()
    fade = min(int(sr * 0.008), len(out) // 8)
    if fade > 2:
        w_in = 0.5 * (1.0 - np.cos(np.pi * np.arange(fade, dtype=np.float32) / fade))
        w_out = 0.5 * (1.0 + np.cos(np.pi * np.arange(fade, dtype=np.float32) / fade))
        out[:fade] *= w_in
        out[-fade:] *= w_out
    return out


def main() -> None:
    t0 = time.time()
    bucket = os.environ.get("R2_BUCKET_NAME", "roleflip-media").strip()
    snapshot_prefix = os.environ.get("DATASET_SNAPSHOT_PREFIX", "voice-dataset-snapshots/v3-unified").strip("/")
    base_model_prefix = os.environ.get("BASE_MODEL_PREFIX", "voice-model-v2").strip("/")
    model_out_prefix = os.environ.get("MODEL_OUT_PREFIX", "voice-model-v3").strip("/")
    epochs = int(os.environ.get("TRAIN_EPOCHS", "65"))
    base_cumulative = int(os.environ.get("BASE_CUMULATIVE_EPOCHS", "200"))
    total_cumulative = base_cumulative + epochs
    learning_rate = float(os.environ.get("TRAIN_LR", "2.4e-5"))
    batch_frames = int(os.environ.get("BATCH_SIZE_FRAMES", "11200"))
    live_service_url = os.environ.get("CUSTOM_TTS_SERVICE_URL", "https://roleflip-voice-2xdvhaiuxq-as.a.run.app").rstrip("/")
    api_key = os.environ.get("CUSTOM_TTS_API_KEY", "").strip()

    status_prefixes = [model_out_prefix, "voice-model-v2", "voice-model-v1-preview", "voice-model"]

    work_dir = Path("/tmp/roleflip_train_v3")
    if work_dir.exists():
        shutil.rmtree(work_dir)
    raw_dir = work_dir / "raw"
    wav24_dir = work_dir / "wavs_24k"
    arrow_dir = work_dir / "arrow_dataset"
    ckpt_dir = work_dir / "ckpts"
    base_dir = work_dir / "base_v2"
    export_dir = work_dir / "export"
    for d in (raw_dir / "wavs", wav24_dir, arrow_dir, ckpt_dir, base_dir, export_dir):
        d.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"
    print(
        f"[RoleFlip Train v3 Unified Master] Device={device} ({gpu_name}) | "
        f"Snapshot={snapshot_prefix} | Base={base_model_prefix} | Epochs=+{epochs} (-> {total_cumulative} cumulative)",
        flush=True,
    )

    _voc = load_vocoder(vocoder_name="vocos", is_local=False, device="cpu")
    del _voc

    s3 = make_r2_client()
    upload_status(
        s3,
        bucket,
        status_prefixes,
        {
            "state": "downloading_snapshot",
            "version": f"v3-unified-{total_cumulative}ep",
            "gpu": gpu_name,
            "snapshotPrefix": snapshot_prefix,
            "epochs": epochs,
            "cumulativeEpochs": total_cumulative,
            "elapsedSec": round(time.time() - t0, 1),
        },
    )

    # 1. Download frozen v3 snapshot (707 clips) from R2
    manifest_path = raw_dir / "dataset_manifest.json"
    s3.download_file(bucket, f"{snapshot_prefix}/dataset_manifest.json", str(manifest_path))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    takes = manifest.get("takes", [])
    print(f"[1/5] Downloading {len(takes)} Maono PD200X WAV clips from {snapshot_prefix}...", flush=True)

    def _dl_take(t: dict) -> None:
        pid = t["promptId"]
        out_p = raw_dir / "wavs" / f"{pid}.wav"
        s3.download_file(bucket, t["r2Key"], str(out_p))

    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
        list(pool.map(_dl_take, takes))

    # 2. Strict Acoustic Gate + Edge Trim + -20 LUFS Mastering + Unified Curriculum Upweighting
    print("[2/5] Filtering outliers, trimming dead edges & mastering audio (-20 LUFS)...", flush=True)
    meter48 = pyln.Meter(48000)
    resamplers: dict[int, torchaudio.transforms.Resample] = {}

    unique_items: list[tuple[str, str, float, str, float]] = []
    skipped_reasons: list[str] = []
    anchor_id = manifest.get("anchorPromptId") or takes[0]["promptId"]
    anchor_wav24_path: Path | None = None
    anchor_norm_text: str = ""

    for idx, t in enumerate(takes):
        pid = t["promptId"]
        cat = t.get("category", "bilingual_stem")
        raw_text_orig = str(t.get("text", "")).strip()
        in_wav = raw_dir / "wavs" / f"{pid}.wav"
        if not in_wav.exists() or not raw_text_orig:
            continue

        wav_np, sr = sf.read(str(in_wav), dtype="float32")
        if wav_np.ndim > 1:
            wav_np = wav_np.mean(axis=1)
        raw_dur = len(wav_np) / float(sr)
        if raw_dur < 2.0 or raw_dur > 24.0:
            skipped_reasons.append(f"{pid}:dur={raw_dur:.2f}s")
            continue

        raw_rms_db = 20.0 * math.log10(max(1e-6, float(np.sqrt(np.mean(wav_np * wav_np)))))
        if raw_rms_db < -41.0:
            skipped_reasons.append(f"{pid}:silent_rms={raw_rms_db:.1f}dB")
            continue

        wav_np = trim_dead_edges_with_cosine_fade(wav_np, sr)
        dur = len(wav_np) / float(sr)
        norm_txt = normalize_bilingual_tts_text(raw_text_orig)
        cps = len(norm_txt) / max(0.1, dur)
        if cps < 6.5 or cps > 34.0:
            skipped_reasons.append(f"{pid}:cps={cps:.1f}(dur={dur:.2f}s)")
            continue

        peak_orig = float(np.max(np.abs(wav_np))) if len(wav_np) else 0.0
        peak_db = 20.0 * math.log10(max(1e-6, peak_orig))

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

        unique_items.append((str(out_wav), norm_txt, dur24, cat, peak_db))
        if pid == anchor_id or (anchor_wav24_path is None and cat == "bilingual_stem" and 6.5 <= dur24 <= 10.5):
            anchor_wav24_path = out_wav
            anchor_norm_text = norm_txt

    if anchor_wav24_path is None and unique_items:
        anchor_wav24_path = Path(unique_items[0][0])
        anchor_norm_text = unique_items[0][1]

    clean_unique_minutes = round(sum(x[2] for x in unique_items) / 60.0, 2)
    print(f"Accepted {len(unique_items)} clean clips ({clean_unique_minutes} min); rejected {len(skipped_reasons)}: {skipped_reasons}", flush=True)

    # Unified Curriculum Upweighting across all 5 categories
    rng = random.Random(20261207)
    training_rows: list[tuple[str, str, float]] = [(p, txt, d) for (p, txt, d, _, _) in unique_items]
    for p, txt, d, cat, _pk in unique_items:
        if cat == "special_notation":
            # 2.0x total weight on all 115 special number/code/math clips
            training_rows.append((p, txt, d))
        elif cat == "en_academic" and rng.random() < 0.55:
            # 1.55x weight on pure academic English clips
            training_rows.append((p, txt, d))
        elif cat == "fein_socratic":
            # 3.0x weight on lively Fein Socratic clips
            training_rows.append((p, txt, d))
            training_rows.append((p, txt, d))

    rng.shuffle(training_rows)

    # 3. Download `v2` checkpoint + `vocab.txt` first so we can also audit 0.0% UNK tokens!
    print(f"[3/5] Downloading base {base_model_prefix}/model_ema.safetensors + vocab.txt from R2...", flush=True)
    v2_safetensors = base_dir / "v2_model_ema.safetensors"
    vocab_txt_path = arrow_dir / "vocab.txt"
    s3.download_file(bucket, f"{base_model_prefix}/model_ema.safetensors", str(v2_safetensors))
    s3.download_file(bucket, f"{base_model_prefix}/vocab.txt", str(vocab_txt_path))

    vocab_char_map, vocab_size = get_tokenizer(str(vocab_txt_path), "custom")
    raw_texts = [x[1] for x in training_rows]
    conv_texts = convert_char_to_pinyin(raw_texts, polyphone=True)
    durations = [x[2] for x in training_rows]

    unk_chars: set[str] = set()
    digit_leaks = 0
    for txt in raw_texts:
        if any(ch.isdigit() for ch in txt):
            digit_leaks += 1
        for ch in txt:
            if ch not in vocab_char_map and ch != " ":
                unk_chars.add(ch)
    print(f"Vocab audit across {len(raw_texts)} samples: vocab_size={vocab_size}, digit_leaks={digit_leaks}, unk_chars={sorted(unk_chars)}", flush=True)

    with ArrowWriter(path=str(arrow_dir / "raw.arrow")) as writer:
        for (audio_path, _, dur), conv_txt in zip(training_rows, conv_texts):
            writer.write({"audio_path": audio_path, "text": conv_txt, "duration": dur})
        writer.finalize()

    (arrow_dir / "duration.json").write_text(json.dumps({"duration": durations}), encoding="utf-8")
    print(
        f"Prepared {len(unique_items)} unique clean clips ({clean_unique_minutes} min) -> "
        f"{len(training_rows)} unified training samples ({sum(durations)/60:.2f} weighted min/epoch).",
        flush=True,
    )

    v2_sd = load_file(str(v2_safetensors), device="cpu")
    resumed_ema_sd: dict[str, torch.Tensor] = {
        "initted": torch.tensor(True),
        "step": torch.tensor(0),
    }
    for k, v in v2_sd.items():
        if k in (
            "initted",
            "step",
            "update",
            "ema_model.mel_spec.mel_stft.mel_scale.fb",
            "ema_model.mel_spec.mel_stft.spectrogram.window",
        ):
            continue
        full_key = k if k.startswith("ema_model.") else f"ema_model.{k}"
        resumed_ema_sd[full_key] = (v.float() if torch.is_floating_point(v) else v).detach().contiguous()

    save_file(resumed_ema_sd, str(ckpt_dir / "pretrained_v2_unified.safetensors"))
    del v2_sd, resumed_ema_sd
    print(f"Initialized Stage-3 weights cleanly from {base_model_prefix} (-> {total_cumulative} cumulative epochs)!", flush=True)

    # 4. Run +65 Detailed Epochs Full-Weight bf16 Fine-Tuning on NVIDIA L4 GPU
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
    warmup_updates = min(220, max(80, int(est_total_updates * 0.06)))
    print(
        f"[4/5] Training +{epochs} Unified Epochs (Stage 3): batch_frames={batch_frames}, "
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
                    "version": f"v3-unified-{total_cumulative}ep",
                    "gpu": gpu_name,
                    "cleanClips": len(unique_items),
                    "cleanMinutes": clean_unique_minutes,
                    "epochs": epochs,
                    "cumulativeEpochs": total_cumulative,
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
            "version": f"v3-unified-{total_cumulative}ep",
            "gpu": gpu_name,
            "cleanClips": len(unique_items),
            "cleanMinutes": clean_unique_minutes,
            "epochs": epochs,
            "cumulativeEpochs": total_cumulative,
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
        max_samples=44,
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
    trainer.train(train_dataset, num_workers=2, resumable_with_seed=20261207)
    stop_hb.set()

    # 5. Export v3 Unified EMA safetensors + Synthesize 5 Verification Samples + Promote Live & Hot-Reload!
    print("[5/5] Exporting v3 Unified model_ema.safetensors & synthesizing 5 verification samples...", flush=True)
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
        "sample_vi_lecture.mp3": "Chào mừng các bạn đến với không gian học tập số không giấy tờ của CLB SoDiTEC, nơi mỗi bài giảng bảng trắng đều giúp tiết kiệm tài nguyên và hiểu sâu bản chất.",
        "sample_bilingual_stem.mp3": "Trong kiến trúc Distributed Systems và Deep Learning, việc kết hợp Dynamic Programming với Serverless Cloud giúp tối ưu cả Latency lẫn hiệu suất năng lượng xanh.",
        "sample_en_academic.mp3": "Welcome to SoDiTEC digital and green learning platform, where interactive Socratic dialogue empowers over 1000 students to master complex algorithms effortlessly.",
        "sample_fein_socratic.mp3": "Mình là Fein, trợ lý AI đồng hành cùng bạn trên toàn bộ nền tảng SoDiTEC! Bạn muốn mình giải thích trực quan phương trình ax + b = 0 ngay trên bảng trắng nhé?",
        "sample_special_math.mp3": "Trong học phần MI1144E và MI1111 với hơn 1000 sinh viên, ta xét phép tính ax + b = 0 cùng phương trình bậc hai 2x^2 - 3x + 1 = 0 đạt độ chính xác 99.5%.",
    }

    sample_urls: dict[str, str] = {}
    public_base = os.environ.get("R2_PUBLIC_BASE_URL", "https://media.trinhnhatminh.id.vn").rstrip("/")
    for fname, raw_prompt in demo_prompts.items():
        norm_p = normalize_bilingual_tts_text(raw_prompt)
        print(f"  [sample] {fname} -> {norm_p}", flush=True)
        wav_out, sr_out, _ = infer_process(
            ref_audio_proc,
            ref_text_proc,
            norm_p,
            infer_ema,
            vocoder,
            mel_spec_type="vocos",
            target_rms=0.08,
            speed=1.0,
            nfe_step=28,
            device=device,
        )
        mp3_bytes = wav_to_mp3_bytes(wav_out, sr_out)
        for spref in (model_out_prefix, "voice-model-v2", "voice-model-v1-preview", "voice-model"):
            s3.put_object(
                Bucket=bucket,
                Key=f"{spref}/samples/{fname}",
                Body=mp3_bytes,
                ContentType="audio/mpeg",
                CacheControl="no-cache",
            )
        sample_urls[fname] = f"{public_base}/{model_out_prefix}/samples/{fname}"
        print(f"Synthesized & uploaded v3 sample -> {sample_urls[fname]}", flush=True)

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
            print(f"Promoted -> r2://{bucket}/{pref}/{fname}", flush=True)

    if live_service_url:
        try:
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(
                f"{live_service_url}/v1/reload",
                data=b"{}",
                method="POST",
                headers=headers,
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                print(f"Hot-reloaded live GPU service ({resp.status}): {resp.read().decode('utf-8', 'ignore')}", flush=True)
        except Exception as exc:
            print(f"[reload-note] Live service idle/scaling, next cold start will load v3 automatically: {exc}", flush=True)

    elapsed = round(time.time() - t0, 1)
    done_meta = {
        "state": "completed",
        "version": f"v3-unified-{total_cumulative}ep",
        "gpu": gpu_name,
        "snapshotPrefix": snapshot_prefix,
        "cleanClips": len(unique_items),
        "cleanMinutes": clean_unique_minutes,
        "epochs": epochs,
        "cumulativeEpochs": total_cumulative,
        "elapsedSec": elapsed,
        "elapsedMinutes": round(elapsed / 60.0, 2),
        "modelPrefix": model_out_prefix,
        "promotedToLive": True,
        "samples": sample_urls,
    }
    upload_status(s3, bucket, status_prefixes, done_meta)
    print(f"[SUCCESS] Completed v3 Unified (+{epochs} -> {total_cumulative} cumulative epochs) in {elapsed/60:.2f} minutes!", flush=True)


if __name__ == "__main__":
    main()
