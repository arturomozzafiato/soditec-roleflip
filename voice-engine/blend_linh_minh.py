"""
SoDiTEC x RoleFlip — Linear Weight Interpolation ("Model Soup") for Khánh Linh (`blend_linh_minh.py`)

Fixes pronunciation drift / mispronunciation in Khánh Linh's fine-tuned F5-TTS model by
interpolating weights between Nhật Minh's converged 265-epoch bilingual base checkpoint
(`voice-model/model_ema.safetensors`) and Khánh Linh's fine-tuned checkpoint
(`voice-models/linh/model_ema.safetensors`):

    W_out = (1.0 - alpha) * W_minh + alpha * W_linh   (default alpha = 0.35)

Also inspects `voice-datasets/linh/dataset_manifest.json` on R2 to select the cleanest
5-9s, moderate-pace (10-18 chars/sec), non-clipped reference anchor (`ref_anchor.wav` +
`ref_anchor.txt`).

Dry-run / local export by default; pass `--promote` to upload to R2 (`voice-models/linh/`)
and hot-reload the live GPU server (`/v1/reload?voice_id=linh`).
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import boto3
import torch
from safetensors.torch import load_file, save_file


def make_r2_client():
    account_id = os.environ["R2_ACCOUNT_ID"].strip()
    return boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name="auto",
    )


def select_best_anchor(takes: list[dict]) -> dict | None:
    """Pick the cleanest 5-9s, moderate-pace, non-clipped bilingual/stem take."""
    candidates: list[tuple[float, dict]] = []
    for t in takes:
        if t.get("clipped"):
            continue
        dur = float(t.get("durationSec") or 0.0)
        text = str(t.get("text") or "").strip()
        if not text or dur < 4.5 or dur > 10.0:
            continue
        cps = len(text) / max(0.5, dur)
        if cps < 9.0 or cps > 20.0:
            continue
        # Prefer 5.5-8.5s duration, ~13.5 cps pace, and bilingual_stem/lecture category.
        dur_penalty = abs(dur - 7.0)
        cps_penalty = abs(cps - 14.0) * 0.35
        cat_bonus = -1.2 if t.get("category") in ("bilingual_stem", "lecture") else 0.0
        score = dur_penalty + cps_penalty + cat_bonus
        candidates.append((score, t))

    if not candidates:
        return next((t for t in takes if not t.get("clipped") and float(t.get("durationSec") or 0) >= 3.0), None)
    candidates.sort(key=lambda pair: pair[0])
    return candidates[0][1]


def blend_checkpoints(minh_path: Path, linh_path: Path, out_path: Path, alpha: float) -> dict:
    """Linearly interpolate floating-point tensors between Minh base and Linh fine-tuned."""
    if not (0.0 <= alpha <= 1.0):
        raise ValueError(f"alpha must be in [0.0, 1.0], got {alpha}")

    sd_minh = load_file(str(minh_path), device="cpu")
    sd_linh = load_file(str(linh_path), device="cpu")

    blended: dict[str, torch.Tensor] = {}
    interpolated_count = 0
    copied_count = 0

    for k, v_minh in sd_minh.items():
        v_linh = sd_linh.get(k)
        if (
            v_linh is not None
            and v_linh.shape == v_minh.shape
            and torch.is_floating_point(v_minh)
            and torch.is_floating_point(v_linh)
        ):
            mixed = (1.0 - alpha) * v_minh.float() + alpha * v_linh.float()
            blended[k] = mixed.to(dtype=v_minh.dtype).contiguous()
            interpolated_count += 1
        else:
            blended[k] = v_minh.contiguous()
            copied_count += 1

    out_path.parent.mkdir(parents=True, exist_ok=True)
    save_file(blended, str(out_path))
    return {
        "alpha": alpha,
        "interpolatedTensors": interpolated_count,
        "copiedTensors": copied_count,
        "outputPath": str(out_path),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Blend Minh 265ep base + Linh fine-tuned F5-TTS weights.")
    parser.add_argument("--alpha", type=float, default=float(os.environ.get("BLEND_ALPHA", "0.35")))
    parser.add_argument("--work-dir", type=Path, default=Path("/tmp/rf_blend_linh"))
    parser.add_argument("--promote", action="store_true", help="Upload blended model & best anchor to R2 and reload GPU.")
    args = parser.parse_args()

    bucket = os.environ.get("R2_BUCKET_NAME", "roleflip-media").strip()
    s3 = make_r2_client()
    args.work_dir.mkdir(parents=True, exist_ok=True)

    minh_ckpt = args.work_dir / "minh_model_ema.safetensors"
    linh_ckpt = args.work_dir / "linh_model_ema.safetensors"
    blended_ckpt = args.work_dir / "model_ema.safetensors"

    print("[1/4] Downloading Minh & Linh checkpoints from R2...")
    s3.download_file(bucket, "voice-model/model_ema.safetensors", str(minh_ckpt))
    s3.download_file(bucket, "voice-models/linh/model_ema.safetensors", str(linh_ckpt))

    print(f"[2/4] Interpolating weights with alpha={args.alpha:.2f} (Minh={1-args.alpha:.2f}, Linh={args.alpha:.2f})...")
    stats = blend_checkpoints(minh_ckpt, linh_ckpt, blended_ckpt, args.alpha)
    print("Blend summary:", json.dumps(stats, indent=2))

    print("[3/4] Selecting cleanest 5-9s anchor from voice-datasets/linh/dataset_manifest.json...")
    manifest_obj = s3.get_object(Bucket=bucket, Key="voice-datasets/linh/dataset_manifest.json")
    manifest = json.loads(manifest_obj["Body"].read().decode("utf-8"))
    best_take = select_best_anchor(manifest.get("takes", []))
    anchor_wav = args.work_dir / "ref_anchor.wav"
    anchor_txt = args.work_dir / "ref_anchor.txt"
    if best_take:
        s3.download_file(bucket, best_take["r2Key"], str(anchor_wav))
        anchor_txt.write_text(str(best_take["text"]).strip() + "\n", encoding="utf-8")
        print(f"Selected anchor: {best_take.get('promptId')} ({best_take.get('durationSec')}s)")
    else:
        print("Warning: no suitable anchor found in manifest; keeping existing anchor.")

    if not args.promote:
        print(f"[4/4] Dry-run complete. Blended weights saved locally at {blended_ckpt}. Pass --promote to upload to R2.")
        return

    print("[4/4] Promoting blended weights & anchor to r2://{}/voice-models/linh/ ...".format(bucket))
    s3.upload_file(
        str(blended_ckpt),
        bucket,
        "voice-models/linh/model_ema.safetensors",
        ExtraArgs={"ContentType": "application/octet-stream", "CacheControl": "no-cache"},
    )
    if anchor_wav.exists() and anchor_txt.exists():
        s3.upload_file(
            str(anchor_wav),
            bucket,
            "voice-models/linh/ref_anchor.wav",
            ExtraArgs={"ContentType": "audio/wav", "CacheControl": "no-cache"},
        )
        s3.upload_file(
            str(anchor_txt),
            bucket,
            "voice-models/linh/ref_anchor.txt",
            ExtraArgs={"ContentType": "text/plain; charset=utf-8", "CacheControl": "no-cache"},
        )

    status_doc = {
        "state": "completed",
        "version": f"v4-linh-soup-a{int(round(args.alpha * 100))}",
        "voiceId": "linh",
        "speakerName": "Bùi Khánh Linh",
        "blendAlpha": args.alpha,
        "anchorPromptId": best_take.get("promptId") if best_take else None,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }
    s3.put_object(
        Bucket=bucket,
        Key="voice-models/linh/training_status.json",
        Body=json.dumps(status_doc, ensure_ascii=False, indent=2).encode("utf-8"),
        ContentType="application/json; charset=utf-8",
        CacheControl="no-cache",
    )

    live_url = os.environ.get("LIVE_SERVICE_URL", "").strip().rstrip("/")
    api_key = os.environ.get("CUSTOM_TTS_API_KEY", "").strip()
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
            print("Reloaded live GPU:", resp.status, resp.read().decode("utf-8", "ignore"))


if __name__ == "__main__":
    main()
