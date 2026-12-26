"""
SoDiTEC x RoleFlip — Joint Multi-Speaker Replay Fine-Tuning for Khánh Linh (`train_linh_joint.py`)

Prevents catastrophic forgetting of Vietnamese/English STEM pronunciation by training on a
1:1 balanced mix of Nhật Minh's clean anchor-quality clips (`voice-dataset/`) and Khánh Linh's
clean clips (`voice-datasets/linh/`), starting from Nhật Minh's 265-epoch checkpoint at a low
learning rate (`8e-6`, `40` epochs).

Resulting checkpoint preserves Minh's pronunciation precision while encoding Linh's vocal timbre
when conditioned on Linh's `ref_anchor.wav` + `ref_anchor.txt`.
"""

from __future__ import annotations

import concurrent.futures
import json
import math
import os
import random
import shutil
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import boto3
import torch
from datasets import Dataset as ArrowDataset
from datasets.arrow_writer import ArrowWriter
from safetensors.torch import load_file, save_file

from f5_tts.model import CFM, DiT, Trainer
from f5_tts.model.dataset import CustomDataset
from f5_tts.model.utils import convert_char_to_pinyin, get_tokenizer

from text_norm import normalize_bilingual_tts_text
from train_linh_100ep import (
    F5TTS_BASE_CFG,
    HOP_LENGTH,
    MEL_SPEC_TYPE,
    N_FFT,
    N_MEL,
    TARGET_SR,
    WIN_LENGTH,
    clean_master_audio,
    make_r2_client,
    upload_status,
)


def _fetch_speaker_items(
    s3,
    bucket: str,
    dataset_prefix: str,
    speaker_tag: str,
    raw_dir: Path,
    clean_dir: Path,
) -> list[dict]:
    manifest_obj = s3.get_object(Bucket=bucket, Key=f"{dataset_prefix}/dataset_manifest.json")
    manifest = json.loads(manifest_obj["Body"].read().decode("utf-8"))
    takes = manifest.get("takes", [])

    def _process(take: dict):
        pid = f"{speaker_tag}_{take['promptId']}"
        raw_p = raw_dir / f"{pid}.wav"
        clean_p = clean_dir / f"{pid}.wav"
        s3.download_file(bucket, take["r2Key"], str(raw_p))
        dur = clean_master_audio(raw_p, clean_p)
        norm_text = normalize_bilingual_tts_text(take.get("text", ""))
        cps = len(norm_text) / max(0.5, dur)
        if take.get("clipped") or dur < 1.8 or dur > 24.0 or cps < 6.0 or cps > 32.0:
            return None
        return {
            "speaker": speaker_tag,
            "promptId": pid,
            "category": take.get("category", "bilingual_stem"),
            "wav_path": str(clean_p),
            "text": norm_text,
            "duration": dur,
        }

    items: list[dict] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for res in pool.map(_process, takes):
            if res is not None:
                items.append(res)
    return items


def main() -> None:
    t0 = time.time()
    bucket = os.environ.get("R2_BUCKET_NAME", "roleflip-media").strip()
    epochs = int(os.environ.get("TRAIN_EPOCHS", "40"))
    lr = float(os.environ.get("TRAIN_LR", "8e-6"))
    live_url = os.environ.get("LIVE_SERVICE_URL", "").strip().rstrip("/")
    api_key = os.environ.get("CUSTOM_TTS_API_KEY", "").strip()

    s3 = make_r2_client()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "cpu"

    work = Path("/tmp/rf_linh_joint")
    if work.exists():
        shutil.rmtree(work)
    raw_dir = work / "raw_wavs"
    clean_dir = work / "clean_wavs"
    arrow_dir = work / "arrow_ds"
    ckpt_dir = work / "checkpoints"
    export_dir = work / "export"
    base_dir = work / "minh_base"
    for d in (raw_dir, clean_dir, arrow_dir, ckpt_dir, export_dir, base_dir):
        d.mkdir(parents=True, exist_ok=True)

    print("[1/5] Fetching clean clips for both Linh and Minh...")
    linh_items = _fetch_speaker_items(s3, bucket, "voice-datasets/linh", "linh", raw_dir, clean_dir)
    minh_items = _fetch_speaker_items(s3, bucket, "voice-dataset", "minh", raw_dir, clean_dir)
    if not linh_items or not minh_items:
        raise RuntimeError(f"Missing clips: linh={len(linh_items)}, minh={len(minh_items)}")

    # 1:1 balanced replay dataset so Minh's pronunciation anchors every epoch
    random.seed(20261218)
    target_n = min(len(linh_items), len(minh_items))
    minh_sample = random.sample(minh_items, target_n) if len(minh_items) > target_n else minh_items
    linh_sample = random.sample(linh_items, target_n) if len(linh_items) > target_n else linh_items
    combined = linh_sample + minh_sample
    random.shuffle(combined)
    print(f"[2/5] Balanced 1:1 joint dataset: {len(linh_sample)} Linh + {len(minh_sample)} Minh = {len(combined)} clips")

    base_ckpt = base_dir / "model_ema.safetensors"
    vocab_path = base_dir / "vocab.txt"
    s3.download_file(bucket, "voice-model/model_ema.safetensors", str(base_ckpt))
    s3.download_file(bucket, "voice-model/vocab.txt", str(vocab_path))
    vocab_char_map, vocab_size = get_tokenizer(str(vocab_path), "custom")

    durations = [x["duration"] for x in combined]
    with ArrowWriter(path=str(arrow_dir / "raw.arrow")) as writer:
        for it in combined:
            tokens = convert_char_to_pinyin([it["text"]], polyphone=True)[0]
            writer.write({"audio_path": it["wav_path"], "text": tokens, "duration": it["duration"]})
        writer.finalize()
    (arrow_dir / "duration.json").write_text(json.dumps({"duration": durations}), encoding="utf-8")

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
    ema_sd = load_file(str(base_ckpt), device="cpu")
    torch.save({"ema_model_state_dict": ema_sd}, ckpt_dir / "pretrained_minh_265ep.pt")
    del ema_sd

    updates_per_epoch = max(1, math.ceil(len(combined) / 8))
    est_total_updates = updates_per_epoch * epochs

    upload_status(
        s3,
        bucket,
        "voice-models/linh",
        {
            "state": "training",
            "version": f"v4-linh-joint-{epochs}ep",
            "voiceId": "linh",
            "speakerName": "Bùi Khánh Linh",
            "gpu": gpu_name,
            "linhClips": len(linh_sample),
            "minhReplayClips": len(minh_sample),
            "epochs": epochs,
            "lr": lr,
        },
    )

    print(f"[3/5] Training joint replay ({epochs} epochs, lr={lr}, ~{est_total_updates} updates)...")
    trainer = Trainer(
        model,
        epochs=epochs,
        learning_rate=lr,
        num_warmup_updates=min(80, max(16, est_total_updates // 12)),
        save_per_updates=max(updates_per_epoch * 10, 200),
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
    train_dataset = CustomDataset(hf_ds, durations=durations, preprocessed_mel=False, **mel_spec_kwargs)
    trainer.train(train_dataset, num_workers=2, resumable_with_seed=20261218)

    print("[4/5] Exporting model_ema.safetensors to r2://{}/voice-models/linh/ ...".format(bucket))
    final_ckpt = ckpt_dir / "model_last.pt"
    trained_raw = torch.load(final_ckpt, map_location="cpu", weights_only=False)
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
    out_safetensors = export_dir / "model_ema.safetensors"
    save_file(fp16_state, str(out_safetensors))
    s3.upload_file(
        str(out_safetensors),
        bucket,
        "voice-models/linh/model_ema.safetensors",
        ExtraArgs={"ContentType": "application/octet-stream", "CacheControl": "no-cache"},
    )

    if live_url:
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        req = urllib.request.Request(
            f"{live_url}/v1/reload?voice_id=linh",
            data=b"{}",
            method="POST",
            headers=headers,
        )
        with urllib.request.urlopen(req, timeout=120) as resp:
            print("Hot-reloaded Linh on live GPU:", resp.status, resp.read().decode("utf-8", "ignore"))

    elapsed = round(time.time() - t0, 1)
    upload_status(
        s3,
        bucket,
        "voice-models/linh",
        {
            "state": "completed",
            "version": f"v4-linh-joint-{epochs}ep",
            "voiceId": "linh",
            "speakerName": "Bùi Khánh Linh",
            "elapsedSec": elapsed,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        },
    )
    print(f"[5/5] Done in {elapsed / 60:.2f} min.")


if __name__ == "__main__":
    main()
