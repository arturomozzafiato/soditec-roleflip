FROM pytorch/pytorch:2.4.1-cuda12.4-cudnn9-runtime

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    sox \
    libsox-fmt-all \
    git \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && python -c "import torch, torchaudio, numpy, pyarrow, datasets, soundfile, pyloudnorm, safetensors, boto3; from datasets.arrow_writer import ArrowWriter; from f5_tts.model import CFM, DiT, Trainer; from f5_tts.model.dataset import load_dataset; from f5_tts.infer.utils_infer import infer_process, infer_batch_process, load_model, load_vocoder; print('ALL IMPORTS VERIFIED')"

COPY text_norm.py server.py shared-math-speech-spec.json train_v1.py train_v4_multispeaker.py ./

ENV PORT=8080
ENV PYTHONUNBUFFERED=1
ENV HF_HOME=/tmp/hf_cache

CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1"]
