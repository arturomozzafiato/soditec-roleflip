"""RoleFlip's local Vietnamese ASR worker. Uses existing weights and never downloads models."""

import base64
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def installed_model():
    configured = os.environ.get("ROLEFLIP_WHISPER_MODEL")
    cache = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "whisper"
    choices = [Path(configured).expanduser()] if configured else [cache / "base.pt", cache / "tiny.pt"]
    return next((p.resolve() for p in choices if p.is_file()), None)


def ffmpeg_binary():
    binary = shutil.which(os.environ.get("FFMPEG_PATH") or "ffmpeg")
    if binary:
        return binary
    if importlib.util.find_spec("imageio_ffmpeg"):
        from imageio_ffmpeg import get_ffmpeg_exe
        return get_ffmpeg_exe()
    return None


def emit(value):
    print(json.dumps(value, ensure_ascii=True, allow_nan=False), flush=True)


def recognize(item, model, ffmpeg, cuda):
    import numpy as np

    lecture = "file" in item
    maximum = 3600 if lecture else 65
    source = item["file"] if lecture else "pipe:0"
    audio = None if lecture else base64.b64decode(item["audio"], validate=True)
    args = [
        ffmpeg, "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file,pipe" if lecture else "pipe",
        "-threads", "1", "-i", source, "-map", "0:a:0", "-t", str(maximum + 1),
        "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1",
    ]
    decoded = subprocess.run(args, input=audio, capture_output=True, timeout=130 if lecture else 15, check=True)
    pcm = np.frombuffer(decoded.stdout, np.int16).astype(np.float32) / 32768
    duration = len(pcm) / 16000
    if duration > maximum:
        return {"error": "Bài giảng nhận dạng cục bộ tối đa 60 phút." if lecture else "Lượt nói tối đa 65 giây."}
    if not len(pcm) or np.max(np.abs(pcm)) < 0.0005:
        return {"text": "", "segments": [], "duration": duration}
    result = model.transcribe(
        pcm, language="vi", task="transcribe", fp16=cuda, verbose=None,
        temperature=0.0, beam_size=1, condition_on_previous_text=False,
        initial_prompt=item.get("terms", "")[:200] or None,
    )
    segments = []
    for seg in result.get("segments", []):
        if seg.get("no_speech_prob", 0) > 0.6 and seg.get("avg_logprob", 0) < -1:
            continue
        start, end = max(0, float(seg["start"])), min(duration, float(seg["end"]))
        text = seg["text"].strip()
        if text and end > start:
            segments.append({"start": start, "end": end, "text": text})
    return {"text": " ".join(s["text"] for s in segments), "segments": segments if lecture else [], "duration": duration}


def main():
    ffmpeg = ffmpeg_binary()
    model_path = installed_model()
    available = bool(ffmpeg and model_path and all(importlib.util.find_spec(name) for name in ("whisper", "torch", "numpy")))
    if "--probe" in sys.argv:
        emit({"available": available})
        return
    if not available:
        emit({"ready": False})
        return
    import torch
    import whisper

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    cuda = torch.cuda.is_available()
    model = whisper.load_model(str(model_path), device="cuda" if cuda else "cpu")
    emit({"ready": True})
    for line in sys.stdin.buffer:
        try:
            item = json.loads(line)
            try:
                output = recognize(item, model, ffmpeg, cuda)
            except (ValueError, KeyError, OSError, RuntimeError, subprocess.SubprocessError):
                output = {"error": "Không đọc được âm thanh. Hãy kiểm tra tệp có tiếng hoặc thử ghi lại."}
            emit({"id": item["id"], **output})
            del item, output
        finally:
            del line


if __name__ == "__main__":
    main()
