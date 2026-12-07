"""
SoDiTEC · RoleFlip — Ultra-Low-Latency Multi-Voice GPU Bilingual Voice Server (`v7`)
Key upgrades:
  1. NVIDIA L4 Tensor Core `bfloat16` autocast (`allow_tf32=True`, `torch.inference_mode()`) on the 22-layer
     DiT Flow-Matching ODE loop while keeping Vocos ISTFT waveform reconstruction in pure FP32 (`~2x` faster TTFA
     with zero BFloat16 ISTFT distortion!).
  2. Multi-Voice Support (`minh`, `linh`, `hoang`, `vy`) on ONE Serverless L4 GPU (`$0` extra idle cost):
     - `minh` uses the primary trained checkpoint & anchor at `R2_MODEL_BASE_URL` (`.../voice-model`).
     - `linh`, `hoang`, `vy` dynamically load & cache their recorded studio anchor (`ref_anchor.wav` + `ref_anchor.txt`)
       and optional per-speaker `model_ema.safetensors` from `R2_PUBLIC_BASE_URL/voice-models/<voice_id>/`.
     - `/v1/reload?voice_id=<voice_id>` hot-reloads any newly recorded speaker anchor in real time.
  3. Prosody-Preserving Full-Sentence Synthesis (`max_words=34`) + fast `-q:a 2` 192kbps LAME MP3 encoding.
"""

import os
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Iterator

import numpy as np
import torch
from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from f5_tts.infer.utils_infer import (
    infer_process,
    load_model,
    load_vocoder,
    preprocess_ref_audio_text,
)
from f5_tts.model import DiT

from text_norm import normalize_bilingual_tts_text, split_bilingual_clauses

if torch.cuda.is_available():
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True

app = FastAPI(title="RoleFlip Bilingual Multi-Voice Engine v7 (BF16 Tensor Cores)")

WEIGHTS_DIR = Path(os.environ.get("VOICE_MODEL_DIR", "/tmp/roleflip_weights"))
R2_MODEL_BASE_URL = os.environ.get(
    "R2_MODEL_BASE_URL", "https://media.trinhnhatminh.id.vn/voice-model"
).rstrip("/")
R2_PUBLIC_ROOT = os.environ.get(
    "R2_PUBLIC_BASE_URL",
    re.sub(r"/voice-model[^/]*$", "", R2_MODEL_BASE_URL) or "https://media.trinhnhatminh.id.vn",
).rstrip("/")
API_SECRET = os.environ.get("CUSTOM_TTS_API_KEY", "").strip()
VALID_VOICE_IDS = {"minh", "linh", "hoang", "vy"}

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

_load_lock = threading.Lock()
_infer_lock = threading.Lock()
_state: dict[str, Any] = {
    "ready": False,
    "model": None,
    "vocoder": None,
    "ref_audio": None,
    "ref_text": "",
    "device": "cuda" if torch.cuda.is_available() else "cpu",
}
_voice_profiles_cache: dict[str, dict[str, Any]] = {}
_negative_anchor_until: dict[str, float] = {}


def _normalize_voice_id(raw: str | None) -> str:
    clean = (raw or "minh").strip().lower()
    return clean if clean in VALID_VOICE_IDS else "minh"


def _wrap_vocoder_fp32(vocoder: Any) -> Any:
    """
    Ensures Vocos ISTFT always executes in crisp FP32 even when DiT runs under CUDA `bfloat16` autocast
    (PyTorch `torch.istft` does not accept `bfloat16` tensors).
    """
    if getattr(vocoder, "_rf_fp32_wrapped", False):
        return vocoder
    orig_decode = getattr(vocoder, "decode", None)
    if callable(orig_decode):
        def _fp32_decode(mel: torch.Tensor, *args: Any, **kwargs: Any) -> torch.Tensor:
            with torch.autocast(device_type="cuda", enabled=False):
                return orig_decode(mel.float(), *args, **kwargs)

        vocoder.decode = _fp32_decode
        vocoder._rf_fp32_wrapped = True
    return vocoder


def _clear_dit_cache(mdl: Any = None) -> None:
    target = mdl or _state.get("model")
    tr = getattr(target, "transformer", None)
    if tr is not None:
        if hasattr(tr, "clear_cache"):
            try:
                tr.clear_cache()
            except Exception:
                pass
        for attr in ("text_cond", "text_uncond"):
            if hasattr(tr, attr):
                try:
                    setattr(tr, attr, None)
                except Exception:
                    pass


def _download_url_to_file(url: str, dest: Path, timeout: int = 90) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "RoleFlip-VoiceEngine/7.0", "Cache-Control": "no-cache"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest, "wb") as out:
            shutil.copyfileobj(resp, out)
        return dest.exists() and dest.stat().st_size >= 8
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return False
        raise


def _ensure_weights_downloaded(force: bool = False) -> None:
    if force and WEIGHTS_DIR.exists():
        shutil.rmtree(WEIGHTS_DIR)
    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    for fname in ("model_ema.safetensors", "vocab.txt", "ref_anchor.wav", "ref_anchor.txt"):
        fpath = WEIGHTS_DIR / fname
        if force or not fpath.exists() or fpath.stat().st_size < 8:
            ok = _download_url_to_file(f"{R2_MODEL_BASE_URL}/{fname}", fpath, timeout=120)
            if not ok:
                raise RuntimeError(f"Missing required base model asset: {R2_MODEL_BASE_URL}/{fname}")


def _run_dit_infer(
    ref_audio: str,
    ref_text: str,
    clause: str,
    model_obj: Any,
    vocoder: Any,
    speed: float,
    nfe_step: int,
    device: str,
):
    use_bf16 = device == "cuda"
    with torch.inference_mode(), torch.autocast(
        device_type="cuda" if use_bf16 else "cpu",
        dtype=torch.bfloat16,
        enabled=use_bf16,
    ):
        return infer_process(
            ref_audio,
            ref_text,
            clause,
            model_obj,
            vocoder,
            mel_spec_type="vocos",
            target_rms=0.08,
            cross_fade_duration=0.14,
            speed=speed,
            nfe_step=nfe_step,
            cfg_strength=2.0,
            sway_sampling_coef=-1.0,
            device=device,
        )


def ensure_engine_loaded(force_reload: bool = False) -> None:
    if _state["ready"] and not force_reload:
        return
    with _load_lock:
        if _state["ready"] and not force_reload:
            return
        with _infer_lock:
            _ensure_weights_downloaded(force=force_reload)
            device = _state["device"]
            raw_vocoder = _state["vocoder"] or load_vocoder(
                vocoder_name="vocos", is_local=False, device=device
            )
            vocoder = _wrap_vocoder_fp32(raw_vocoder)
            ema_model = load_model(
                DiT,
                F5TTS_BASE_CFG,
                str(WEIGHTS_DIR / "model_ema.safetensors"),
                mel_spec_type="vocos",
                vocab_file=str(WEIGHTS_DIR / "vocab.txt"),
                device=device,
            )
            raw_ref_text = normalize_bilingual_tts_text(
                (WEIGHTS_DIR / "ref_anchor.txt").read_text(encoding="utf-8")
            )
            ref_audio, ref_text = preprocess_ref_audio_text(
                str(WEIGHTS_DIR / "ref_anchor.wav"), raw_ref_text
            )
            _state["vocoder"] = vocoder
            _state["model"] = ema_model
            _state["ref_audio"] = ref_audio
            _state["ref_text"] = ref_text
            if force_reload:
                _voice_profiles_cache.clear()
                _negative_anchor_until.clear()

            try:
                _clear_dit_cache(ema_model)
                _run_dit_infer(
                    ref_audio,
                    ref_text,
                    "xin chào.",
                    ema_model,
                    vocoder,
                    speed=1.0,
                    nfe_step=16,
                    device=device,
                )
            except Exception:
                pass
            finally:
                _clear_dit_cache(ema_model)
            _state["ready"] = True


def resolve_voice_runtime(voice_id_raw: str | None, force_reload: bool = False) -> tuple[Any, str, str]:
    ensure_engine_loaded()
    voice_id = _normalize_voice_id(voice_id_raw)
    if voice_id == "minh":
        return _state["model"], _state["ref_audio"], _state["ref_text"]

    if not force_reload and voice_id in _voice_profiles_cache:
        entry = _voice_profiles_cache[voice_id]
        return entry["model"], entry["ref_audio"], entry["ref_text"]

    now = time.monotonic()
    if not force_reload and _negative_anchor_until.get(voice_id, 0.0) > now:
        raise HTTPException(
            status_code=404,
            detail=f"Voice anchor for '{voice_id}' has not been recorded yet.",
        )

    with _load_lock:
        if not force_reload and voice_id in _voice_profiles_cache:
            entry = _voice_profiles_cache[voice_id]
            return entry["model"], entry["ref_audio"], entry["ref_text"]

        vdir = WEIGHTS_DIR / "voices" / voice_id
        if force_reload and vdir.exists():
            shutil.rmtree(vdir)
        vdir.mkdir(parents=True, exist_ok=True)

        base_url = f"{R2_PUBLIC_ROOT}/voice-models/{voice_id}"
        wav_path = vdir / "ref_anchor.wav"
        txt_path = vdir / "ref_anchor.txt"

        ok_wav = _download_url_to_file(f"{base_url}/ref_anchor.wav", wav_path, timeout=45)
        ok_txt = ok_wav and _download_url_to_file(f"{base_url}/ref_anchor.txt", txt_path, timeout=30)
        if not (ok_wav and ok_txt):
            _negative_anchor_until[voice_id] = time.monotonic() + 20.0
            raise HTTPException(
                status_code=404,
                detail=f"Voice anchor for '{voice_id}' has not been recorded yet.",
            )

        raw_ref_text = normalize_bilingual_tts_text(txt_path.read_text(encoding="utf-8"))
        ref_audio, ref_text = preprocess_ref_audio_text(str(wav_path), raw_ref_text)

        # Optional per-speaker fine-tuned weights if present; otherwise zero-shot with unified DiT model
        speaker_model = _state["model"]
        custom_ckpt = vdir / "model_ema.safetensors"
        try:
            if _download_url_to_file(f"{base_url}/model_ema.safetensors", custom_ckpt, timeout=90):
                vocab_path = vdir / "vocab.txt"
                if not _download_url_to_file(f"{base_url}/vocab.txt", vocab_path, timeout=30):
                    vocab_path = WEIGHTS_DIR / "vocab.txt"
                with _infer_lock:
                    speaker_model = load_model(
                        DiT,
                        F5TTS_BASE_CFG,
                        str(custom_ckpt),
                        mel_spec_type="vocos",
                        vocab_file=str(vocab_path),
                        device=_state["device"],
                    )
        except Exception:
            speaker_model = _state["model"]

        _negative_anchor_until.pop(voice_id, None)
        _voice_profiles_cache[voice_id] = {
            "model": speaker_model,
            "ref_audio": ref_audio,
            "ref_text": ref_text,
        }
        return speaker_model, ref_audio, ref_text


def _check_auth(authorization: str | None) -> None:
    if not API_SECRET:
        return
    expected = f"Bearer {API_SECRET}"
    if (authorization or "").strip() != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")


def _polish_pcm_to_int16_bytes(
    wav: np.ndarray, sample_rate: int = 24000, add_tail_pause_ms: int = 0
) -> bytes:
    arr = np.asarray(wav, dtype=np.float32).reshape(-1).copy()
    if arr.size == 0:
        return b""

    arr -= float(np.mean(arr))

    peak = float(np.max(np.abs(arr)))
    if peak > 0.85:
        arr *= 0.85 / peak

    fade_in = min(int(sample_rate * 0.010), arr.size // 6)
    fade_out = min(int(sample_rate * 0.014), arr.size // 6)
    if fade_in > 1:
        w_in = 0.5 * (1.0 - np.cos(np.pi * np.arange(fade_in, dtype=np.float32) / fade_in))
        arr[:fade_in] *= w_in
    if fade_out > 1:
        w_out = 0.5 * (1.0 + np.cos(np.pi * np.arange(fade_out, dtype=np.float32) / fade_out))
        arr[-fade_out:] *= w_out

    if add_tail_pause_ms > 0:
        pad = np.zeros(int(sample_rate * (add_tail_pause_ms / 1000.0)), dtype=np.float32)
        arr = np.concatenate([arr, pad])

    return (arr * 32767.0).astype(np.int16).tobytes()


def _encode_pcm16_to_studio_mp3(pcm16: bytes, sample_rate: int = 24000) -> bytes:
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-af",
            "highpass=f=70,aresample=44100:filter_size=16",
            "-codec:a",
            "libmp3lame",
            "-ar",
            "44100",
            "-ac",
            "1",
            "-b:a",
            "192k",
            "-q:a",
            "2",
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


def _synthesize_clean_pcm16(
    text: str, speed: float, nfe_step: int, voice_id: str = "minh"
) -> tuple[bytes, int]:
    model_obj, ref_audio, ref_text = resolve_voice_runtime(voice_id)
    # Full-sentence prosody: synthesize up to 34 words in one uninterrupted DiT pass (no mid-sentence comma chops!)
    clauses = split_bilingual_clauses(text, max_words=34)
    if not clauses:
        return b"", 24000

    pcm_parts: list[bytes] = []
    out_sr = 24000
    with _infer_lock:
        for idx, clause in enumerate(clauses):
            _clear_dit_cache(model_obj)
            try:
                wav, sr, _ = _run_dit_infer(
                    ref_audio,
                    ref_text,
                    clause,
                    model_obj,
                    _state["vocoder"],
                    speed=speed,
                    nfe_step=nfe_step,
                    device=_state["device"],
                )
                out_sr = sr
                tail_ms = 100 if idx < len(clauses) - 1 else 35
                pcm_parts.append(_polish_pcm_to_int16_bytes(wav, sr, add_tail_pause_ms=tail_ms))
            finally:
                _clear_dit_cache(model_obj)

    return b"".join(pcm_parts), out_sr


class TtsPayload(BaseModel):
    text: str = Field(..., min_length=1, max_length=3000)
    voice_id: str = Field(default="minh", max_length=32)
    speed: float = Field(default=1.0, ge=0.7, le=1.4)
    nfe_step: int = Field(default=24, ge=16, le=48)


@app.get("/health")
def health():
    return {
        "ok": True,
        "ready": _state["ready"],
        "device": _state["device"],
        "bf16TensorCores": _state["device"] == "cuda",
        "loadedVoices": ["minh", *sorted(_voice_profiles_cache.keys())],
        "version": "v7-multivoice-bf16-fast",
    }


@app.get("/warmup")
def warmup(authorization: str | None = Header(default=None)):
    _check_auth(authorization)
    ensure_engine_loaded()
    return {
        "ok": True,
        "warm": True,
        "device": _state["device"],
        "bf16TensorCores": _state["device"] == "cuda",
        "version": "v7-multivoice-bf16-fast",
    }


@app.post("/v1/reload")
def reload_weights(
    voice_id: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    _check_auth(authorization)
    if voice_id and _normalize_voice_id(voice_id) != "minh":
        vid = _normalize_voice_id(voice_id)
        _voice_profiles_cache.pop(vid, None)
        _negative_anchor_until.pop(vid, None)
        resolve_voice_runtime(vid, force_reload=True)
        return {"ok": True, "reloadedVoice": vid}
    ensure_engine_loaded(force_reload=True)
    return {"ok": True, "reloaded": True, "modelBaseUrl": R2_MODEL_BASE_URL}


@app.post("/v1/tts")
def synthesize_mp3(payload: TtsPayload, authorization: str | None = Header(default=None)):
    _check_auth(authorization)
    vid = _normalize_voice_id(payload.voice_id)
    pcm16, sr = _synthesize_clean_pcm16(payload.text, payload.speed, payload.nfe_step, vid)
    mp3_bytes = _encode_pcm16_to_studio_mp3(pcm16, sr)
    return Response(
        content=mp3_bytes,
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-TTS-Provider": "custom-bilingual-f5-v7-bf16",
            "X-Fein-Voice-Id": vid,
        },
    )


@app.post("/v1/tts/stream")
def synthesize_stream(payload: TtsPayload, authorization: str | None = Header(default=None)):
    _check_auth(authorization)
    vid = _normalize_voice_id(payload.voice_id)
    model_obj, ref_audio, ref_text = resolve_voice_runtime(vid)
    clauses = split_bilingual_clauses(payload.text, max_words=32)

    def stream_generator() -> Iterator[bytes]:
        if not clauses:
            return
        if len(clauses) == 1:
            pcm16, sr = _synthesize_clean_pcm16(clauses[0], payload.speed, payload.nfe_step, vid)
            mp3 = _encode_pcm16_to_studio_mp3(pcm16, sr)
            for off in range(0, len(mp3), 16384):
                yield mp3[off : off + 16384]
            return

        enc = subprocess.Popen(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "s16le",
                "-ar",
                "24000",
                "-ac",
                "1",
                "-i",
                "pipe:0",
                "-af",
                "highpass=f=70,aresample=44100:filter_size=16",
                "-codec:a",
                "libmp3lame",
                "-ar",
                "44100",
                "-ac",
                "1",
                "-b:a",
                "192k",
                "-q:a",
                "2",
                "-flush_packets",
                "1",
                "-write_xing",
                "0",
                "-id3v2_version",
                "0",
                "-f",
                "mp3",
                "pipe:1",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        out_chunks: list[bytes] = []
        out_lock = threading.Lock()
        reader_done = threading.Event()

        def _reader() -> None:
            try:
                assert enc.stdout is not None
                while True:
                    data = enc.stdout.read(8192)
                    if not data:
                        break
                    with out_lock:
                        out_chunks.append(data)
            finally:
                reader_done.set()

        threading.Thread(target=_reader, daemon=True).start()

        try:
            assert enc.stdin is not None
            for idx, clause in enumerate(clauses):
                with _infer_lock:
                    _clear_dit_cache(model_obj)
                    try:
                        wav, sr, _ = _run_dit_infer(
                            ref_audio,
                            ref_text,
                            clause,
                            model_obj,
                            _state["vocoder"],
                            speed=payload.speed,
                            nfe_step=payload.nfe_step,
                            device=_state["device"],
                        )
                        tail_ms = 100 if idx < len(clauses) - 1 else 35
                        pcm_part = _polish_pcm_to_int16_bytes(wav, sr, add_tail_pause_ms=tail_ms)
                    finally:
                        _clear_dit_cache(model_obj)

                enc.stdin.write(pcm_part)
                enc.stdin.flush()
                with out_lock:
                    ready_now = out_chunks[:]
                    out_chunks.clear()
                for b in ready_now:
                    yield b

            enc.stdin.close()
            enc.stdin = None
            reader_done.wait(timeout=15.0)
            with out_lock:
                remaining = out_chunks[:]
                out_chunks.clear()
            for b in remaining:
                yield b
        finally:
            if enc.stdin:
                try:
                    enc.stdin.close()
                except Exception:
                    pass
            enc.wait(timeout=5.0)

    return StreamingResponse(
        stream_generator(),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-TTS-Provider": "custom-bilingual-f5-stream-v7-bf16",
            "X-Fein-Voice-Id": vid,
        },
    )
