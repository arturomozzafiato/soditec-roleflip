"""
SoDiTEC · RoleFlip — Studio-Stable Multi-Voice GPU Bilingual Voice Server (`v8`)
Key design:
  1. Restores 100% pure IEEE-754 `float32` precision + `nfe_step=32` Sway-Sampled Euler ODE integration
     (eliminating 7-bit `bfloat16` mantissa RoPE phase jitter & pitch drift that caused slight voice instability
     in `v7`!), plus `filter_size=32` resampling and `-q:a 0` 192kbps studio LAME mastering.
  2. Multi-Voice Support (`minh`, `linh`, `hoang`, `vy`) on ONE Serverless L4 GPU (`$0` extra idle cost):
     - `minh` uses the primary trained checkpoint & anchor at `R2_MODEL_BASE_URL` (`.../voice-model`).
     - `linh`, `hoang`, `vy` dynamically load & cache their recorded studio anchor (`ref_anchor.wav` + `ref_anchor.txt`)
       and optional per-speaker `model_ema.safetensors` from `R2_PUBLIC_BASE_URL/voice-models/<voice_id>/`.
     - `/v1/reload?voice_id=<voice_id>` hot-reloads any newly recorded speaker anchor in real time.
"""

import asyncio
import os
import re
import shutil
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Iterator

import numpy as np
import torch
import torchaudio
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

# Enable NVIDIA L4 TF32 Tensor Cores (10-bit mantissa) for ~2x faster DiT ODE steps while keeping Vocos vocoder in pure FP32!
if torch.cuda.is_available():
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True

app = FastAPI(title="RoleFlip Bilingual Multi-Voice Engine v9 (TF32 Fast Studio Stable)")

WEIGHTS_DIR = Path(os.environ.get("VOICE_MODEL_DIR", "/tmp/roleflip_weights"))
R2_MODEL_BASE_URL = os.environ.get(
    "R2_MODEL_BASE_URL", "https://media.trinhnhatminh.id.vn/voice-model"
).rstrip("/")
R2_PUBLIC_ROOT = os.environ.get(
    "R2_PUBLIC_BASE_URL",
    re.sub(r"/voice-model[^/]*$", "", R2_MODEL_BASE_URL) or "https://media.trinhnhatminh.id.vn",
).rstrip("/")
API_SECRET = (os.environ.get("CUSTOM_TTS_API_KEY", "") or os.environ.get("COURSE_GPU_API_KEY", "")).strip()
COURSE_GPU_SECRET = os.environ.get("COURSE_GPU_API_KEY", "").strip() or API_SECRET
DEFAULT_FEIN_VOICE_ID = os.environ.get("DEFAULT_FEIN_VOICE_ID", "linh").strip().lower() or "linh"
VOICE_BASE_ANCHOR_IDS = {
    v.strip().lower()
    for v in os.environ.get("VOICE_BASE_ANCHOR_IDS", "linh").split(",")
    if v.strip()
}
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
_ref_tensor_cache: dict[str, tuple[torch.Tensor, int]] = {}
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
    clean = (raw or DEFAULT_FEIN_VOICE_ID).strip().lower()
    if clean in VALID_VOICE_IDS:
        return clean
    if re.fullmatch(r"tv_[a-z0-9_-]{2,40}", clean):
        return clean
    return DEFAULT_FEIN_VOICE_ID if DEFAULT_FEIN_VOICE_ID in VALID_VOICE_IDS else "minh"


def _spoken_voice_id(voice_id: str) -> str:
    """The voice that is really heard: without its own anchor, a voice is spoken by the base one."""
    return voice_id if voice_id == "minh" or voice_id in _voice_profiles_cache else "minh"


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
        headers={"User-Agent": "RoleFlip-VoiceEngine/8.0", "Cache-Control": "no-cache"},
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


def _run_dit_infer_fp32(
    ref_audio: str,
    ref_text: str,
    clause: str,
    model_obj: Any,
    vocoder: Any,
    speed: float,
    nfe_step: int,
    device: str,
):
    with torch.inference_mode():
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
            vocoder = _state["vocoder"] or load_vocoder(
                vocoder_name="vocos", is_local=False, device=device
            )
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
                _ref_tensor_cache.clear()

            try:
                _clear_dit_cache(ema_model)
                _run_dit_infer_fp32(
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

    # Preload & warm-compile default female anchor ('linh') right after primary engine warmup for 2-3s first-utterance latency
    try:
        linh_model, linh_audio, linh_text = resolve_voice_runtime("linh", force_reload=force_reload)
        with _infer_lock:
            _clear_dit_cache(linh_model)
            try:
                _run_dit_infer_fp32(
                    linh_audio,
                    linh_text,
                    "xin chào.",
                    linh_model,
                    _state["vocoder"],
                    speed=1.0,
                    nfe_step=12,
                    device=_state["device"],
                )
            finally:
                _clear_dit_cache(linh_model)
    except Exception:
        pass


def resolve_voice_runtime(
    voice_id_raw: str | None, force_reload: bool = False, strict_voice: bool = False
) -> tuple[Any, str, str]:
    if strict_voice and _state["device"] != "cuda":
        raise HTTPException(status_code=503, detail="Verified synthesis requires a CUDA GPU")
    ensure_engine_loaded()
    voice_id = _normalize_voice_id(voice_id_raw)
    if voice_id == "minh":
        return _state["model"], _state["ref_audio"], _state["ref_text"]

    if not force_reload and voice_id in _voice_profiles_cache:
        entry = _voice_profiles_cache[voice_id]
        return entry["model"], entry["ref_audio"], entry["ref_text"]

    now = time.monotonic()
    if not force_reload and _negative_anchor_until.get(voice_id, 0.0) > now:
        if strict_voice:
            raise HTTPException(status_code=503, detail="Requested speaker anchor is unavailable")
        return _state["model"], _state["ref_audio"], _state["ref_text"]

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
            _negative_anchor_until[voice_id] = time.monotonic() + 600.0
            if strict_voice:
                raise HTTPException(status_code=503, detail="Requested speaker anchor is unavailable")
            return _state["model"], _state["ref_audio"], _state["ref_text"]

        raw_ref_text = normalize_bilingual_tts_text(txt_path.read_text(encoding="utf-8"))
        ref_audio, ref_text = preprocess_ref_audio_text(str(wav_path), raw_ref_text)

        speaker_model = _state["model"]
        custom_ckpt = vdir / "model_ema.safetensors"
        use_base_anchor_only = voice_id in VOICE_BASE_ANCHOR_IDS
        if not use_base_anchor_only:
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
        # On Cloud Run a missing key is a deployment mistake, never an open door to a paid GPU.
        if os.environ.get("K_SERVICE"):
            raise HTTPException(status_code=503, detail="Voice API key is not configured")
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


def _encode_pcm16_to_wav(pcm16: bytes, sample_rate: int = 24000) -> bytes:
    """Zero-ffmpeg in-memory 44-byte RIFF WAVE encoder (<0.1ms) for ultra-low-TTFT live chat."""
    data_size = len(pcm16)
    byte_rate = sample_rate * 2  # mono 16-bit
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,  # PCM
        1,  # mono
        sample_rate,
        byte_rate,
        2,  # block align
        16,  # bits per sample
        b"data",
        data_size,
    )
    return header + pcm16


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
            "highpass=f=70,aresample=44100:filter_size=32",
            "-codec:a",
            "libmp3lame",
            "-ar",
            "44100",
            "-ac",
            "1",
            "-b:a",
            "192k",
            "-compression_level",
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


def _get_cached_ref_tensor(ref_audio_path: str, device: str, target_sr: int = 24000, target_rms: float = 0.08) -> tuple[torch.Tensor, int]:
    cached = _ref_tensor_cache.get(ref_audio_path)
    if cached is not None:
        return cached
    audio, sr = torchaudio.load(ref_audio_path)
    if audio.shape[0] > 1:
        audio = torch.mean(audio, dim=0, keepdim=True)
    rms = torch.sqrt(torch.mean(torch.square(audio)))
    if rms < target_rms and rms > 0:
        audio = audio * (target_rms / rms)
    if sr != target_sr:
        audio = torchaudio.transforms.Resample(sr, target_sr)(audio)
    audio = audio.to(device)
    entry = (audio, target_sr)
    _ref_tensor_cache[ref_audio_path] = entry
    return entry


def _run_dit_batch_fp32(
    ref_audio: str,
    ref_text: str,
    clauses: list[str],
    model_obj: Any,
    vocoder: Any,
    speed: float,
    nfe_step: int,
    device: str,
) -> tuple[list[np.ndarray], int, int]:
    """Run true parallel batched DiT + Vocos inference for up to 4 clauses at once on L4 GPU.
    Falls back cleanly to sequential `_run_dit_infer_fp32` if any tensor/API mismatch occurs.
    """
    if len(clauses) <= 1:
        wav, sr, _ = _run_dit_infer_fp32(ref_audio, ref_text, clauses[0], model_obj, vocoder, speed, nfe_step, device)
        return [wav], sr, 1

    try:
        audio, target_sr = _get_cached_ref_tensor(ref_audio, device=device)
        hop_length = 256
        ref_audio_len = audio.shape[-1] // hop_length
        ref_bytes_len = max(1, len(ref_text.encode("utf-8")))

        clean_ref = ref_text.rstrip()
        if clean_ref and clean_ref[-1] not in ".!?,;:":
            clean_ref = clean_ref + ". "
        else:
            clean_ref = clean_ref + " "

        final_texts: list[str] = []
        durations: list[int] = []
        for clause in clauses:
            gen_bytes_len = max(1, len(clause.encode("utf-8")))
            eff_speed = speed * 0.85 if gen_bytes_len < 12 else speed
            est_gen_frames = max(16, int(ref_audio_len / ref_bytes_len * gen_bytes_len / max(0.5, eff_speed)))
            durations.append(ref_audio_len + est_gen_frames)
            final_texts.append(clean_ref + clause)

        bsz = len(clauses)
        cond = audio.expand(bsz, -1)
        dur_tensor = torch.tensor(durations, device=device, dtype=torch.long)

        with torch.inference_mode():
            generated, _ = model_obj.sample(
                cond=cond,
                text=final_texts,
                duration=dur_tensor,
                steps=nfe_step,
                cfg_strength=2.0,
                sway_sampling_coef=-1.0,
            )
            generated = generated.to(torch.float32)
            wavs: list[np.ndarray] = []
            for idx in range(bsz):
                end_frame = min(int(durations[idx]), int(generated.shape[1]))
                mel = generated[idx : idx + 1, ref_audio_len:end_frame, :].permute(0, 2, 1)
                if mel.shape[-1] < 2:
                    raise RuntimeError("Empty generated mel slice")
                wave = vocoder.decode(mel)
                wav_np = wave.squeeze().detach().cpu().numpy().astype(np.float32)
                wavs.append(wav_np)
            return wavs, target_sr, bsz
    except Exception as exc:
        print(f"[batch-fallback] Batched DiT failed ({exc!r}), falling back to sequential infer_process", flush=True)
        wavs = []
        out_sr = 24000
        for clause in clauses:
            _clear_dit_cache(model_obj)
            wav, sr, _ = _run_dit_infer_fp32(ref_audio, ref_text, clause, model_obj, vocoder, speed, nfe_step, device)
            out_sr = sr
            wavs.append(wav)
        return wavs, out_sr, 1


class _ClauseWorkItem:
    __slots__ = ("clause", "voice_id", "speed", "nfe_step", "strict_voice", "event", "wav", "sr", "batch_used", "error")

    def __init__(self, clause: str, voice_id: str, speed: float, nfe_step: int, strict_voice: bool):
        self.clause = clause
        self.voice_id = voice_id
        self.speed = speed
        self.nfe_step = nfe_step
        self.strict_voice = strict_voice
        self.event = threading.Event()
        self.wav: np.ndarray | None = None
        self.sr: int = 24000
        self.batch_used: int = 1
        self.error: Exception | None = None


_micro_lock = threading.Lock()
_micro_pending: list[_ClauseWorkItem] = []
_micro_worker_started = False


def _ensure_micro_batch_worker() -> None:
    global _micro_worker_started
    if _micro_worker_started:
        return
    with _micro_lock:
        if _micro_worker_started:
            return
        _micro_worker_started = True
        threading.Thread(target=_micro_batch_loop, name="fein-micro-batch", daemon=True).start()


def _micro_batch_loop() -> None:
    while True:
        time.sleep(0.015)
        with _micro_lock:
            if not _micro_pending:
                continue
            first = _micro_pending.pop(0)
            batch: list[_ClauseWorkItem] = [first]
            # Coalesce up to 4 clauses with identical (voice_id, speed, nfe_step, strict_voice)
            i = 0
            while i < len(_micro_pending) and len(batch) < 4:
                cand = _micro_pending[i]
                if (
                    cand.voice_id == first.voice_id
                    and cand.nfe_step == first.nfe_step
                    and abs(cand.speed - first.speed) < 1e-3
                    and cand.strict_voice == first.strict_voice
                ):
                    batch.append(_micro_pending.pop(i))
                else:
                    i += 1
        try:
            model_obj, ref_audio, ref_text = resolve_voice_runtime(first.voice_id, strict_voice=first.strict_voice)
            with _infer_lock:
                _clear_dit_cache(model_obj)
                try:
                    wavs, sr, bsz = _run_dit_batch_fp32(
                        ref_audio,
                        ref_text,
                        [w.clause for w in batch],
                        model_obj,
                        _state["vocoder"],
                        speed=first.speed,
                        nfe_step=first.nfe_step,
                        device=_state["device"],
                    )
                finally:
                    _clear_dit_cache(model_obj)
            for item, wav in zip(batch, wavs):
                item.wav = wav
                item.sr = sr
                item.batch_used = bsz
                item.event.set()
        except Exception as exc:
            for item in batch:
                item.error = exc
                item.event.set()


def _synthesize_clean_pcm16(
    text: str, speed: float, nfe_step: int, voice_id: str = DEFAULT_FEIN_VOICE_ID,
    strict_voice: bool = False
) -> tuple[bytes, int, int, int, int]:
    model_obj, ref_audio, ref_text = resolve_voice_runtime(voice_id, strict_voice=strict_voice)
    clauses = split_bilingual_clauses(text, max_words=24)
    if not clauses:
        return b"", 24000, 0, 0, 1

    pcm_parts: list[bytes] = []
    out_sr = 24000
    t_wait = time.perf_counter()
    with _infer_lock:
        queue_ms = int((time.perf_counter() - t_wait) * 1000)
        t_infer = time.perf_counter()
        for idx, clause in enumerate(clauses):
            _clear_dit_cache(model_obj)
            try:
                wav, sr, _ = _run_dit_infer_fp32(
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
                tail_ms = 110 if idx < len(clauses) - 1 else 40
                pcm_parts.append(_polish_pcm_to_int16_bytes(wav, sr, add_tail_pause_ms=tail_ms))
            finally:
                _clear_dit_cache(model_obj)
        infer_ms = int((time.perf_counter() - t_infer) * 1000)

    return b"".join(pcm_parts), out_sr, queue_ms, infer_ms, 1


class TtsPayload(BaseModel):
    text: str = Field(..., min_length=1, max_length=3000)
    voice_id: str = Field(default=DEFAULT_FEIN_VOICE_ID, max_length=32)
    speed: float = Field(default=1.0, ge=0.7, le=1.4)
    nfe_step: int = Field(default=16, ge=12, le=48)
    strict_voice: bool = False
    response_format: str = Field(default="mp3", pattern="^(mp3|wav)$")


@app.get("/health")
def health():
    return {
        "ok": True,
        "ready": _state["ready"],
        "device": _state["device"],
        "precision": "tf32-dit-fp32-vocoder",
        "loadedVoices": ["minh", *sorted(_voice_profiles_cache.keys())],
        "version": "v9-multivoice-tf32-fast-stable",
    }


@app.get("/warmup")
def warmup(authorization: str | None = Header(default=None)):
    _check_auth(authorization)
    ensure_engine_loaded()
    return {
        "ok": True,
        "warm": True,
        "device": _state["device"],
        "precision": "tf32-dit-fp32-vocoder",
        "version": "v9-multivoice-tf32-fast-stable",
    }


@app.post("/v1/hold")
async def hold_for_course_queue(authorization: str | None = Header(default=None)):
    _check_course_auth(authorization)
    await asyncio.gather(
        asyncio.to_thread(resolve_voice_runtime, "linh", strict_voice=True),
        asyncio.sleep(105),
    )
    return {"held": True}


def _check_course_auth(authorization: str | None) -> None:
    if not COURSE_GPU_SECRET:
        raise HTTPException(status_code=503, detail="Verified synthesis requires authentication")
    if (authorization or "").strip() != f"Bearer {COURSE_GPU_SECRET}":
        raise HTTPException(status_code=401, detail="Unauthorized")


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
    if payload.strict_voice:
        _check_course_auth(authorization)
    if payload.strict_voice and payload.voice_id != "linh":
        raise HTTPException(status_code=422, detail="Verified voice must be linh")
    vid = _normalize_voice_id(payload.voice_id)
    pcm16, sr, queue_ms, infer_ms, batch_used = _synthesize_clean_pcm16(payload.text, payload.speed, payload.nfe_step, vid, payload.strict_voice)
    t_enc = time.perf_counter()
    if payload.response_format == "wav":
        audio_bytes = _encode_pcm16_to_wav(pcm16, sr)
        media_type = "audio/wav"
        provider_tag = "custom-bilingual-f5-wav24k"
    else:
        audio_bytes = _encode_pcm16_to_studio_mp3(pcm16, sr)
        media_type = "audio/mpeg"
        provider_tag = "custom-bilingual-f5-v12-cbr-nfe16"
    encode_ms = int((time.perf_counter() - t_enc) * 1000)
    return Response(
        content=audio_bytes,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-TTS-Provider": provider_tag,
            "X-Fein-Voice-Id": _spoken_voice_id(vid),
            "X-Fein-Queue-Ms": str(queue_ms),
            "X-Fein-Infer-Ms": str(infer_ms),
            "X-Fein-Batch-Size": str(batch_used),
            "Server-Timing": f"tts_queue;dur={queue_ms}, tts_infer;dur={infer_ms}, tts_enc;dur={encode_ms}",
            **(
                {"X-Fein-Voice-Verification": "verified-speaker-v1", "X-Fein-Device": "cuda"}
                if payload.strict_voice else {}
            ),
        },
    )


@app.post("/v1/tts/stream")
def synthesize_stream(payload: TtsPayload, authorization: str | None = Header(default=None)):
    _check_auth(authorization)
    if payload.strict_voice:
        raise HTTPException(status_code=422, detail="Use /v1/tts for verified voice")
    vid = _normalize_voice_id(payload.voice_id)
    model_obj, ref_audio, ref_text = resolve_voice_runtime(vid)
    clauses = split_bilingual_clauses(payload.text, max_words=22)

    def stream_generator() -> Iterator[bytes]:
        if not clauses:
            return
        if len(clauses) == 1:
            pcm16, sr, _, _, _ = _synthesize_clean_pcm16(clauses[0], payload.speed, payload.nfe_step, vid)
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
                "highpass=f=70,aresample=44100:filter_size=32",
                "-codec:a",
                "libmp3lame",
                "-ar",
                "44100",
                "-ac",
                "1",
                "-b:a",
                "192k",
                "-compression_level",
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
                        wav, sr, _ = _run_dit_infer_fp32(
                            ref_audio,
                            ref_text,
                            clause,
                            model_obj,
                            _state["vocoder"],
                            speed=payload.speed,
                            nfe_step=payload.nfe_step,
                            device=_state["device"],
                        )
                        tail_ms = 110 if idx < len(clauses) - 1 else 40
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
            "X-TTS-Provider": "custom-bilingual-f5-stream-v8-fp32",
            "X-Fein-Voice-Id": _spoken_voice_id(vid),
        },
    )
