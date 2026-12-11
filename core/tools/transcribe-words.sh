#!/usr/bin/env bash
set -e
# description: Transcribe a video/audio file to WORD-level transcript, one word per timed cue (Cohere Transcribe 2 Nano, native word timestamps; needed by the Autocut Agent). The app saves it as <name>.words.srt
# input: file
# Same environment handling as ../transcribe.sh (TRANSCRIBE_PYTHON, TRANSCRIBE_LANGUAGE, default "auto"). stdout = JSON only; diagnostics go to stderr.
# Verbatim mode: fillers ("uh", "um") and repetitions stay in, so Autocut can find and cut them.
if [ -n "${TRANSCRIBE_PYTHON:-}" ]; then
  PY="$TRANSCRIBE_PYTHON"
elif [ -x ~/AI\ Security\ Academy/venv3.14/bin/python ]; then
  PY=~/AI\ Security\ Academy/venv3.14/bin/python
else
  PY=python3
fi
[ -z "$1" ] && { echo "Usage: transcribe-words <audio_or_video_file>" >&2; exit 1; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_WAV=$(mktemp /tmp/transcribe_XXXXXX.wav); ERR_LOG=$(mktemp /tmp/transcribe_XXXXXX.log)
trap 'rm -f "$TMP_WAV" "$ERR_LOG"' EXIT
ffmpeg -y -hide_banner -loglevel error -i "$1" -ar 16000 -ac 1 -c:a pcm_s16le "$TMP_WAV"

export HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_XET=1 TRANSFORMERS_VERBOSITY=error  # Xet transfers can stall; plain HTTPS resumes reliably
"$PY" -I "$HERE/asr/transcribe2.py" "$TMP_WAV" words --language "${TRANSCRIBE_LANGUAGE:-auto}" --mode verbatim 2>"$ERR_LOG" \
  || { status=$?; echo "transcribe-words: transcription failed (exit $status):" >&2; cat "$ERR_LOG" >&2; exit $status; }
grep -hE '^(CUDA failed|note:)' "$ERR_LOG" >&2 || true
