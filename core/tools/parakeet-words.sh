#!/usr/bin/env bash
set -e
# description: Transcribe a video/audio file to WORD-level transcript, one word per timed cue (parakeet token timestamps; needed by the Autocut Agent). The app saves it as <name>.words.srt
# input: file
# Same environment handling as ../parakeet.sh. stdout = JSON only; diagnostics go to stderr.
if [ -n "${PARAKEET_PYTHON:-}" ]; then
  PY="$PARAKEET_PYTHON"
else
  source ~/AI\ Security\ Academy/venv3.14/bin/activate
  export LD_LIBRARY_PATH=$(python -c 'import nvidia.cudnn; print(nvidia.cudnn.__path__[0] + "/lib")'):$LD_LIBRARY_PATH
  PY=~/AI\ Security\ Academy/venv3.14/bin/python
fi
[ -z "$1" ] && { echo "Usage: parakeet-words <audio_or_video_file>" >&2; exit 1; }
TMP_WAV=$(mktemp /tmp/parakeet_XXXXXX.wav); ERR_LOG=$(mktemp /tmp/parakeet_XXXXXX.log); trap 'rm -f "$TMP_WAV" "$ERR_LOG"' EXIT
MODEL_DIR="$HOME/.cache/parakeet-tdt-0.6b-v2-onnx"
ffmpeg -y -hide_banner -loglevel error -i "$1" -ar 16000 -ac 1 -c:a pcm_s16le "$TMP_WAV"
"$PY" -c '
import os, sys, json, onnx_asr
vad = onnx_asr.load_vad("silero")
def load(p):
    path = sys.argv[2] if os.path.exists(os.path.join(sys.argv[2], "encoder-model.onnx.data")) else None
    return onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2", path, providers=p).with_vad(vad).with_timestamps()
try: model = load(["CUDAExecutionProvider", "CPUExecutionProvider"])
except Exception as e:
    print("CUDA init failed, using CPU: %s" % str(e).splitlines()[0][:120], file=sys.stderr)
    model = load(["CPUExecutionProvider"])
FRAME = 0.08  # parakeet-tdt encoder frame = 80 ms: the resolution of every timestamp
words = []
for seg in model.recognize(sys.argv[1]):
    toks, ts = seg.tokens or [], seg.timestamps or []
    cur = None
    for tk, t in zip(toks, ts):
        t = seg.start + float(t)
        if cur is None or tk.startswith("▁") or tk.startswith(" "):
            if cur: words.append(cur)
            cur = {"word": tk.lstrip("▁ "), "start": t, "end": t + FRAME}
        else:
            cur["word"] += tk; cur["end"] = t + FRAME
    if cur: words.append(cur)
for i, w in enumerate(words):   # a word cannot run into the next one
    if i + 1 < len(words): w["end"] = min(w["end"], words[i + 1]["start"])
    w["start"], w["end"] = round(w["start"], 3), round(max(w["end"], w["start"] + 0.02), 3)
words = [w for w in words if w["word"]]
print(json.dumps(words))
' "$TMP_WAV" "$MODEL_DIR" 2>"$ERR_LOG" || { status=$?; echo "parakeet: transcription failed (exit $status):" >&2; cat "$ERR_LOG" >&2; exit $status; }
# the Python run is noisy (onnxruntime warnings) and is only shown in full when it fails; our own notes are passed on
grep -h '^CUDA init failed' "$ERR_LOG" >&2 || true
