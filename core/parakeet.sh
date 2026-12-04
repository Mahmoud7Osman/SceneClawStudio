#!/usr/bin/env bash
set -e
# description: Transcribe a video/audio file to SRT (parakeet, timestamps)

# PARAKEET_PYTHON (set in the Docker image) = a python with onnx-asr installed; CPU only.
# Unset = the original local setup (GPU venv).
if [ -n "${PARAKEET_PYTHON:-}" ]; then
  PY="$PARAKEET_PYTHON"
else
  source ~/AI\ Security\ Academy/venv3.14/bin/activate
  export LD_LIBRARY_PATH=$(python -c 'import nvidia.cudnn; print(nvidia.cudnn.__path__[0] + "/lib")'):$LD_LIBRARY_PATH
  PY=~/AI\ Security\ Academy/venv3.14/bin/python
fi
if [ -z "$1" ]; then
  echo "Usage: parakeet <audio_or_video_file>"
  exit 1
fi

INPUT="$1"
TMP_WAV=$(mktemp /tmp/parakeet_XXXXXX.wav)
ERR_LOG=$(mktemp /tmp/parakeet_XXXXXX.log)
trap 'rm -f "$TMP_WAV" "$ERR_LOG"' EXIT

# onnxruntime rejects external-data files that resolve (via HF cache symlinks)
# outside the model dir, so keep a dereferenced copy of the model.
MODEL_DIR="$HOME/.cache/parakeet-tdt-0.6b-v2-onnx"
if [ ! -f "$MODEL_DIR/encoder-model.onnx.data" ]; then
  SNAP=$(ls -d "$HOME"/.cache/huggingface/hub/models--istupakov--parakeet-tdt-0.6b-v2-onnx/snapshots/* 2>/dev/null | head -1 || true)
  if [ -n "$SNAP" ]; then   # no cached snapshot (fresh machine / Docker): onnx-asr downloads the model itself
    mkdir -p "$MODEL_DIR"
    cp -L --reflink=auto "$SNAP"/* "$MODEL_DIR"/
    chmod u+w "$MODEL_DIR"/*
  fi
fi

ffmpeg -y -hide_banner -loglevel error -i "$INPUT" -ar 16000 -ac 1 -c:a pcm_s16le "$TMP_WAV"

"$PY" -c '
import os, sys, onnx_asr

vad = onnx_asr.load_vad("silero")
def load(providers):
    path = sys.argv[2] if os.path.exists(os.path.join(sys.argv[2], "encoder-model.onnx.data")) else None  # None = download
    return onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2", path, providers=providers).with_vad(vad)

try:
    model = load(["CUDAExecutionProvider", "CPUExecutionProvider"])
except Exception as e:  # e.g. GPU out of memory because another process holds it
    print("CUDA init failed (%s), falling back to CPU" % str(e).splitlines()[0][:120], file=sys.stderr)
    model = load(["CPUExecutionProvider"])

def ts(t):
    ms = int(round(t * 1000))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)

for i, seg in enumerate(model.recognize(sys.argv[1]), 1):
    print(i)
    print(ts(seg.start) + " --> " + ts(seg.end))
    print(seg.text.strip())
    print(flush=True)
' "$TMP_WAV" "$MODEL_DIR" 2>"$ERR_LOG" || { status=$?; echo "parakeet: transcription failed (exit $status):" >&2; cat "$ERR_LOG" >&2; exit $status; }
# the Python run is noisy (onnxruntime warnings) and is only shown in full when it fails; our own notes are passed on
grep -h '^CUDA init failed' "$ERR_LOG" >&2 || true
