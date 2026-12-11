#!/usr/bin/env bash
set -e
# description: Transcribe a video/audio file to SRT (Cohere Transcribe 2 Nano, language auto-detected, word-timed cues)
# Language: TRANSCRIBE_LANGUAGE (default "auto" = the model detects it; or en, fr, de, es, it, pt, nl, pl, el, ar, zh, ja, ko, vi).
# TRANSCRIBE_PYTHON (set in the Docker image) = a python with transformers>=5.27 + torch + torchaudio; GPU when there is one, else CPU.
# Unset = the original local GPU venv when it exists, else python3 from PATH (it needs the packages above).
if [ -n "${TRANSCRIBE_PYTHON:-}" ]; then
  PY="$TRANSCRIBE_PYTHON"
elif [ -x ~/AI\ Security\ Academy/venv3.14/bin/python ]; then
  PY=~/AI\ Security\ Academy/venv3.14/bin/python
else
  PY=python3
fi
[ -z "$1" ] && { echo "Usage: transcribe <audio_or_video_file>" >&2; exit 1; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_WAV=$(mktemp /tmp/transcribe_XXXXXX.wav); ERR_LOG=$(mktemp /tmp/transcribe_XXXXXX.log)
trap 'rm -f "$TMP_WAV" "$ERR_LOG"' EXIT
ffmpeg -y -hide_banner -loglevel error -i "$1" -ar 16000 -ac 1 -c:a pcm_s16le "$TMP_WAV"

export HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_XET=1 TRANSFORMERS_VERBOSITY=error  # Xet transfers can stall; plain HTTPS resumes reliably
"$PY" -I "$HERE/asr/transcribe2.py" "$TMP_WAV" srt --language "${TRANSCRIBE_LANGUAGE:-auto}" 2>"$ERR_LOG" \
  || { status=$?; echo "transcribe: transcription failed (exit $status):" >&2; cat "$ERR_LOG" >&2; exit $status; }
# the Python run is noisy (download / library warnings) and is only shown in full when it fails; our own notes are passed on
grep -hE '^(CUDA failed|note:)' "$ERR_LOG" >&2 || true
