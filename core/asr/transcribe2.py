"""Cohere Transcribe 2 Nano (CohereLabs/cohere-transcribe-2.0-nano, 450M, Apache-2.0) for SceneClaw's transcription tools.

Used by core/transcribe.sh (SRT, one cue per phrase) and core/tools/transcribe-words.sh (JSON, one entry per word).
This folder is not scanned for tools (only core/ and core/tools/ are), so this file is a module, not a tool.

  python transcribe2.py <16 kHz mono wav> srt|words [--language auto|en|fr|...] [--mode verbatim|clean]

Word times come from the model itself (its word-timestamp + word-boundary heads, 10 ms grid): no separate aligner.
language="auto" lets the model detect the spoken language (the Transformers API spells that `None`).
Runs on the GPU when there is one (bf16), else on the CPU (fp32); a GPU that fails (e.g. out of memory) falls back to the CPU.
stdout = the result only; notes and progress go to stderr.
"""
import argparse
import json
import os
import sys
import wave

import numpy as np

MODEL_ID = os.environ.get("TRANSCRIBE_MODEL", "CohereLabs/cohere-transcribe-2.0-nano")
LANGUAGES = {"ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"}
MAX_LENGTH = 512  # decoder tokens per chunk, as the model's generation_config.json sets it
BATCH = int(os.environ.get("TRANSCRIBE_BATCH", "4"))  # chunks (<= ~35 s each) decoded together: bounds GPU memory on long files


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def load_wav(path):
    with wave.open(path, "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise SystemExit("transcribe2: expected 16 kHz mono 16-bit PCM wav (the shell wrapper converts with ffmpeg)")
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0


def load_model(device):
    import torch
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

    processor = AutoProcessor.from_pretrained(MODEL_ID)
    dtype = torch.bfloat16 if device == "cuda" else torch.float32
    model = AutoModelForSpeechSeq2Seq.from_pretrained(MODEL_ID, dtype=dtype).to(device).eval()
    return processor, model


def transcribe(audio, language, mode, device):
    """[(word, start, end)] for the whole audio, times in seconds."""
    import torch

    processor, model = load_model(device)
    inputs = processor.apply_transcription_request(audio, language=language, transcript_mode=mode)
    rows = inputs["input_features"].shape[0]  # long audio is split at quiet points into rows of <= ~35 s
    hop = processor.feature_extractor.hop_length / processor.feature_extractor.sampling_rate
    durations = (inputs["attention_mask"].sum(-1) * hop).tolist()
    words, offset = [], 0.0
    for first in range(0, rows, BATCH):
        part = {k: (v[first:first + BATCH] if hasattr(v, "shape") and v.shape[:1] == (rows,) else v)
                for k, v in inputs.items() if k != "audio_chunk_index"}
        part = {k: (v.to(device, dtype=model.dtype) if hasattr(v, "is_floating_point") and v.is_floating_point() else v.to(device) if hasattr(v, "to") else v)
                for k, v in part.items()}
        with torch.inference_mode():
            # max_length: the model's own (512, generation_config.json). Without that file Transformers' generic default (20 tokens)
            # applies and silently cuts every chunk after ~15 words, so the floor is enforced here.
            out = model.generate(**part, return_alignment_logits=True, do_sample=False,
                                 max_length=max(MAX_LENGTH, getattr(model.generation_config, "max_length", 0) or 0))
        texts = processor.decode(out.sequences, skip_special_tokens=True)
        timed = processor.align_word_timestamps(texts, out.alignment_logits, part["attention_mask"], language=language)
        for i, res in enumerate(timed):  # each row timed on its own, then shifted by the start of its chunk
            if res.get("alignment_error"):
                log("note: chunk %d: %s" % (first + i + 1, res["alignment_error"]))
            for w in res["chunks"]:
                words.append((w["text"], offset + w["timestamp"][0], offset + w["timestamp"][1]))
            offset += durations[first + i]
        log("progress: %d/%d" % (min(first + BATCH, rows), rows))
    return words


def run(audio, language, mode):
    import torch

    if torch.cuda.is_available():
        try:
            return transcribe(audio, language, mode, "cuda")
        except Exception as e:  # e.g. out of GPU memory because another process (Voicebox, a render) holds it
            log("CUDA failed (%s), falling back to CPU" % str(e).splitlines()[0][:160])
            torch.cuda.empty_cache()
    return transcribe(audio, language, mode, "cpu")


def clean_words(raw):
    words = []
    for text, start, end in raw:
        text = text.strip()
        if text:
            words.append({"word": text, "start": round(start, 3), "end": round(end, 3)})
    for i, w in enumerate(words):  # a word cannot run into the next one, and lasts at least 20 ms
        if i + 1 < len(words):
            w["end"] = min(w["end"], words[i + 1]["start"])
        w["end"] = round(max(w["end"], w["start"] + 0.02), 3)
    return words


def srt_time(t):
    ms = int(round(t * 1000))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)


def no_space(text):
    """Chinese and Japanese are written without spaces between words (the model times them token by token)."""
    cjk = sum(1 for c in text if "\u3040" <= c <= "\u30ff" or "\u4e00" <= c <= "\u9fff")
    return cjk * 2 > len(text.replace(" ", ""))


def join(words, sep):
    return sep.join(w["word"] for w in words)


def cues(words, sep, max_sec=7.0, max_chars=84, gap=0.6):
    """Group words into subtitle cues: a new cue after a sentence end, a pause, or when the cue gets too long."""
    out, cur = [], []
    if not sep:
        max_chars = 32  # CJK characters are wide
    for w in words:
        if cur:
            text = join(cur, sep)
            if (w["start"] - cur[-1]["end"] > gap or w["end"] - cur[0]["start"] > max_sec
                    or len(text) + len(sep) + len(w["word"]) > max_chars or text[-1] in ".?!…。？！؟"):
                out.append(cur); cur = []
        cur.append(w)
    if cur:
        out.append(cur)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("output", choices=["srt", "words"])
    ap.add_argument("--language", default="auto", help='"auto" (the model detects it) or a code: ' + ", ".join(sorted(LANGUAGES)))
    ap.add_argument("--mode", default="verbatim", choices=["verbatim", "clean"], help="verbatim keeps fillers (needed to cut them); clean drops them")
    a = ap.parse_args()
    lang = a.language.strip().lower()
    if lang != "auto" and lang not in LANGUAGES:
        raise SystemExit("transcribe2: unsupported language %r (use auto or one of %s)" % (a.language, ", ".join(sorted(LANGUAGES))))
    words = clean_words(run(load_wav(a.wav), None if lang == "auto" else lang, a.mode))
    if a.output == "words":
        print(json.dumps(words, ensure_ascii=False))
        return
    sep = "" if lang in ("zh", "ja") or (lang == "auto" and no_space(join(words, ""))) else " "
    for i, cue in enumerate(cues(words, sep), 1):
        print(i)
        print(srt_time(cue[0]["start"]) + " --> " + srt_time(cue[-1]["end"]))
        print(join(cue, sep))
        print(flush=True)


if __name__ == "__main__":
    main()
