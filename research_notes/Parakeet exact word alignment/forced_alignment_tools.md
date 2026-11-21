# Forced-alignment tools for refining word timestamps (audio + existing transcript)

## Q1: How do the tools work, and what boundary accuracy do they report?

### Takeaway
On the only like-for-like peer-reviewed table (Interspeech 2024, TIMIT/Buckeye), MFA (Kaldi GMM-HMM) beats wav2vec2-CTC aligners (MMS, WhisperX) at every tolerance. At 50 ms the gap is small (TIMIT 89.4% vs 75.7-82.4%). CTC aligners are coarser (20 ms frames, peaky spikes) but need no dictionary. No source I found benchmarks Gentle, aeneas or NFA with comparable tolerance metrics.

### Cited Findings
- Interspeech 2024 comparison, TIMIT word boundaries, % within 10/25/50/100 ms (the table header says 25 ms). MFA 41.6/72.8/89.4/97.4; MMS 18.6/43.5/75.7/94.7; WhisperX 22.4/52.7/82.4/94.2. MMS and WhisperX were scored only on words they recognized correctly, and MFA numbers were taken from an earlier paper. — [arXiv 2406.19363](https://arxiv.org/html/2406.19363v1)
- Same paper, Buckeye word level (with the +-500 ms outlier filter): MFA 41.1/72.2/87.6/94.8; MMS 25.8/54.2/77.2/90.5; WhisperX 22.8/52.3/81.8/93.9. Without the filter, MFA was 39.8/69.9/84.9/91.8, MMS 25.0/52.7/75.0/87.9, WhisperX 18.8/43.1/67.4/77.4. — [arXiv 2406.19363](https://arxiv.org/html/2406.19363v1)
- Same paper, mean/median word error on TIMIT: MFA 21.9/12.5 ms; MMS 68.5/29.3 ms; WhisperX 34.3/23.5 ms. F1@20 ms: MFA 65.7, MMS 35.4, WhisperX 43.5. On Buckeye without the filter, WhisperX mean error was 11,685 ms (gross failures on long utterances); MFA also drifted on long Buckeye utterances. — [arXiv 2406.19363](https://arxiv.org/html/2406.19363v1)
- Setups in that paper: MFA is a Kaldi GMM-HMM trained on 982 h of LibriSpeech with 10 ms frames. MMS is a wav2vec2 multilingual CTC character model (1,107 languages). WhisperX is Whisper with VAD chunking plus wav2vec2 phoneme alignment. — [arXiv 2406.19363](https://arxiv.org/html/2406.19363v1)
- The BFA paper (2025) quotes the same TIMIT figures (72.8% MFA, 52.7% WhisperX) but labels them "20 ms". The source table says 25 ms; the labels conflict between papers. BFA's own phone-onset recall on TIMIT at 20 ms is 71.9% for MFA. — [arXiv 2509.23147](https://arxiv.org/html/2509.23147v1)
- Community benchmark (Aligner-SUPERB, TIMIT dev, 433 utterances), mean word boundary error: MFA 18 ms; ctc-forced-aligner 27 ms; Lhotse MMSForcedAligner 36 ms; WhisperX aligner (wav2vec2-base-960h) 46 ms; NeMo NFA 77 ms. This is not peer reviewed, and the NFA model and config used are not stated on the page. — [Aligner-SUPERB](https://github.com/lifeiteng/Aligner-SUPERB)
- WhisperX approach: Whisper transcribes, then a wav2vec2 CTC phoneme/character model force-aligns the words. The paper reports no per-boundary tolerance numbers on its abstract page, only "state-of-the-art" long-form word segmentation and 12x batched speedup. — [WhisperX paper](https://arxiv.org/abs/2303.00747)
- torchaudio MMS_FA: wav2vec2 (MMS) CTC trained on about 23,000 h across 1,100+ languages, with a `<star>` wildcard token (index 28). The tutorial gives no quantified accuracy. The API is deprecated in torchaudio 2.8 and slated for removal in 2.9. — [torchaudio tutorial](https://docs.pytorch.org/audio/main/tutorials/forced_alignment_for_multilingual_data_tutorial.html)
- ctc-forced-aligner (MahmoudAshraf97): CTC alignment with Hugging Face models (default `mms-300m-1130-forced-aligner`), windowed processing, claims "at least 5x less memory" than the torchaudio API. Supports 1,130+ languages via romanization. The default model is CC-BY-NC 4.0. — [GitHub](https://github.com/MahmoudAshraf97/ctc-forced-aligner)
- NFA: Viterbi over the log-probs of a NeMo CTC (or hybrid CTC-transducer in CTC mode) model; pure transducer models (e.g. Parakeet-TDT) are unsupported. Outputs token/word/segment CTM. The docs give no accuracy numbers, and state that quality improves with more accurate reference text. — [NVIDIA NFA docs](https://docs.nvidia.com/nemo/speech/latest/tools/nemo_forced_aligner.html)
- NFA indirect evidence: Canary trained on NFA-derived timestamps predicts word timestamps with errors of 20-120 ms across four languages (a proxy only). — [arXiv 2505.15646](https://arxiv.org/abs/2505.15646)
- MFA: `mfa align` uses an acoustic model plus a pronunciation dictionary. It is being deprecated in favor of `mfa align_hf`, planned as default in MFA 4.0. — [MFA docs](https://montreal-forced-aligner.readthedocs.io/en/latest/user_guide/workflows/alignment.html)
- aeneas: MFCC + DTW against eSpeak-synthesized TTS audio, not an ASR-based aligner. Its own README gives no accuracy numbers and says it was not designed for word-level alignment, and that ASR-based aligners may do better where good ASR models exist. — [aeneas README](https://github.com/readbeyond/aeneas)
- Gentle: "robust yet lenient forced-aligner built on Kaldi", MIT license, 158 open issues. No quantified accuracy on the README. — [Gentle](https://github.com/lowerquality/gentle)
- Wav2vec2-based alignment results from the CavaAlign model card (self-reported, MFA word starts as reference, LibriSpeech read speech): wav2vec2-base (WhisperX) scores 84.4% of word starts within 50 ms; Whisper small.en timestamps 48.3%. Two independent MFA runs agree with each other on only 89.5% within 50 ms, so the reference is noisy. — [CavaAlign v1](https://huggingface.co/cava-reader/cavaalign-v1)

### Inferences
- For a transcript-given refinement task, expect roughly 75-85% of word boundaries within 50 ms with CTC aligners and about 85-90% with MFA on clean read speech (TIMIT). Real conversational speech will be worse (Buckeye numbers are lower).
- The 20 vs 25 ms labelling conflict means "within 20 ms" figures should be cited as "within 25 ms (table header)" unless the original is rechecked.
- ctc-forced-aligner scoring better than WhisperX in Aligner-SUPERB (27 vs 46 ms) is plausibly due to the larger MMS model vs wav2vec2-base, but this is a single unreviewed benchmark.

### Gaps
- No peer-reviewed word-boundary tolerance table for NFA, Gentle, aeneas or ctc-forced-aligner against human labels.
- The WhisperX paper's full word-segmentation numbers were not retrieved (abstract page only).
- Aligner-SUPERB's NFA configuration (model used) is not stated; the 77 ms may reflect a weak model choice.

## Q2: Model/download sizes, dependencies, ONNX options, CPU speed (3 min and 60 min English)

### Takeaway
No source gives measured 3-min/60-min CPU times for the mainstream tools. Available ONNX/CPU options are an MMS-300M fp16 export (631 MB, non-commercial), Parseh int8 wav2vec2-large-xlsr (CPU, ~2.9 GB RAM), and a 16 MB ONNX CavaAlign (AGPL, 5 min in 12 s). MFA and NFA need heavy stacks (Kaldi/conda; NeMo+PyTorch).

### Cited Findings
- MMS-300M forced-aligner ONNX fp16 export: 631,499,926 bytes; input 16 kHz mono float32 `input_values`, output `logits` [batch, frames, 31], 20 ms frames, blank id 0, romanized a-z plus apostrophe; needs only ONNX Runtime plus vocab.json; CC-BY-NC-4.0. — [tatsu020/mms-300m-fa-onnx](https://huggingface.co/tatsu020/mms-300m-fa-onnx)
- `ctc_forced_aligner` (Deskpai fork) supports ONNX Runtime (`pip install ctc_forced_aligner`, CPU) or PyTorch (`[torch]` extra), with 18 alignment models including WAV2VEC2_ASR_BASE_960H; code is BSD but MMS_FA and its ONNX weights are CC-BY-NC 4.0, and the page warns to pick another model for commercial use. No size or speed numbers given. — [deskpai/ctc_forced_aligner](https://huggingface.co/deskpai/ctc_forced_aligner)
- The original ctc-forced-aligner needs PyTorch, Hugging Face models and FFmpeg; ONNX not mentioned in its README. — [GitHub](https://github.com/MahmoudAshraf97/ctc-forced-aligner)
- Parseh English aligner: wav2vec2-large-xlsr-53-english converted to ONNX opset 17, int8 dynamic quantization; deps NumPy + ONNX Runtime (CPU); Apache-2.0; a 30 s clip took 5.71 s on CPU with 2.92 GB peak RSS; no real-speech accuracy claim; unknown characters get a wildcard score. — [parseh/aligner-en](https://huggingface.co/parseh/aligner-en)
- CavaAlign v1: 14.6M-param conformer-CTC, int8 ONNX, ~16 MB for 35 languages, deps `onnxruntime`, `numpy`, `soundfile`, `num2words`; 5 min of audio in ~12 s on a 4-core laptop CPU at ~0.4 GB peak; windowed so memory stays flat for any length; numba gives ~4x on long files. License AGPL-3.0. Designed for read-aloud audio and tested on LibriSpeech. — [CavaAlign v1](https://huggingface.co/cava-reader/cavaalign-v1)
- wav2vec2-rs (Rust): CPU backend plus optional ONNX Runtime backend for CTC forced alignment, 16 kHz mono (not evaluated further). — [docs.rs wav2vec2-rs](https://docs.rs/crate/wav2vec2-rs/0.1.0)
- MFA: installed via conda-forge (Kaldi, pynini, openfst and others). The sdist is 27 MB; the installed footprint is not stated. Default 3 processes. — [PyPI MFA](https://pypi.org/project/Montreal-Forced-Aligner), [MFA docs](https://montreal-forced-aligner.readthedocs.io/en/latest/user_guide/workflows/alignment.html)
- MFA speed (BFA paper, Table 1): 45 min per 535 s Buckeye clip; 1 min per 3.1 s TIMIT clip, which the authors give as a real-time factor of 52-194x slower than real time. Their GPU method runs 0.05-0.1x. These MFA times likely include per-clip startup and model loading and are probably pessimistic for batch use. — [arXiv 2509.23147](https://arxiv.org/html/2509.23147v1)
- WhisperX: default English alignment model comes from torchaudio pipelines (override example WAV2VEC2_ASR_LARGE_LV60K_960H); install is `pip install whisperx` (PyTorch based); installing numba can speed alignment 30-100x on long files. 70x realtime claim is for large-v2 transcription on GPU, not alignment. — [WhisperX README](https://github.com/m-bain/whisperX)
- NFA: requires NeMo with ASR collection (PyTorch); CPU or GPU; can align 1+ h audio, max length depends on hardware and model; batch_size default 1. — [NVIDIA NFA docs](https://docs.nvidia.com/nemo/speech/latest/tools/nemo_forced_aligner.html)
- aeneas: Python plus ffmpeg, espeak, numpy; C extensions; memory guidance "4 GB RAM => max 2 h audio; 16 GB RAM => max 10 h audio". — [aeneas README](https://github.com/readbeyond/aeneas)
- Gentle: Kaldi-based, installed via Docker (`lowerquality/gentle`) or `install.sh`. — [Gentle](https://github.com/lowerquality/gentle)

### Inferences
- Linear extrapolation of the vendor figures (not measured): Parseh int8 large model at 5.7 s per 30 s (RTF ~0.19) gives ~34 s for 3 min and ~11 min for 60 min, but a 60-min file would need chunking (the 2.9 GB peak was for a 30 s clip). CavaAlign (RTF ~0.04) gives ~7 s for 3 min and ~2.4 min for 60 min.
- A 300M wav2vec2 on CPU is probably RTF 0.1-0.3 (inference from Parseh's large-model figure); the 631 MB MMS fp16 ONNX would need chunking and float16 on CPU may be slow or unsupported in some ORT kernels (inference, untested).
- A Docker image already carrying onnxruntime avoids PyTorch if it uses a pre-exported ONNX CTC model plus a small Viterbi implementation (numpy/numba), as Parseh and CavaAlign do.
- Parakeet-CTC ONNX exports exist (onnx-community, used by parakeet-rs), so the ASR model's own CTC log-probs could in principle be used for forced alignment with no extra model. I did not find a tool documenting this path; it is untested.

### Gaps
- No measured RTF for any tool at 3 min or 60 min; none for torchaudio MMS_FA on CPU or NFA on CPU.
- Installed sizes of MFA (conda env), NeMo, and PyTorch stacks not found in sources.
- Whether onnx-asr exposes CTC log-probs: not confirmed.

## Q3: Failure modes (disfluencies, repeats, numbers/punctuation, OOV) and robustness to ASR errors

### Takeaway
All forced aligners assume the transcript matches the audio. Untranscribed fillers/repetitions and wrong words degrade neighbors; CTC aligners are generally more graceful than globally constrained HMM aligners, and number/symbol tokens need text normalization to the model's character set or they get no timing.

### Cited Findings
- Untranscribed disfluencies degrade standard forced alignment; Kouzelis et al. (Interspeech 2023) use a weakly supervised WFST graph allowing repetitions/omissions. — [Kouzelis 2023](https://www.isca-archive.org/interspeech_2023/kouzelis23_interspeech.pdf), [arXiv 2306.00996](https://arxiv.org/pdf/2306.00996)
- Amann et al. (KIT, 2024): standard CTC alignment "struggles" when transcript and audio diverge (e.g. manual transcript includes a disfluency that ASR omits); they propose a modified CTC alignment. (Snippet-level read, not full paper.) — [Amann 2024](https://h2t.iar.kit.edu/pdf/Amann2024.pdf)
- FuseAlign (arXiv 2609.33650) argues CTC aligners trade precision for robustness, and that in lexicon+HMM systems a local transcript/pronunciation mismatch can propagate through globally constrained Viterbi decoding; MFA docs note occasional catastrophic misalignment. (Secondary snippet, not verified in full text.) — [FuseAlign](https://arxiv.org/pdf/2609.33650)
- WhisperX: words containing characters missing from the alignment model's dictionary (examples "2014." and "£13.60.") get no timing. — [WhisperX README](https://github.com/m-bain/whisperX)
- torchaudio tutorial: transcripts must be normalized (lowercase, a-z, apostrophes, spaces); numbers are dropped unless romanized, which it calls non-trivial. The `<star>` token can absorb untranscribed speech. — [torchaudio tutorial](https://docs.pytorch.org/audio/main/tutorials/forced_alignment_for_multilingual_data_tutorial.html)
- CavaAlign expands digits with `num2words`, has text-skip and audio-skip arcs, and skips speech not in the text; accuracy drops when the text window is much wider than the audio. — [CavaAlign v1](https://huggingface.co/cava-reader/cavaalign-v1)
- Parseh: unknown characters get a wildcard score to keep the path monotonic; the card lists noise, accents, text errors and vocabulary gaps as timestamp-affecting limitations. — [parseh/aligner-en](https://huggingface.co/parseh/aligner-en)
- MFA: OOV words are handled via a G2P model (`--g2p_model_path`, or `--use_g2p` in `align_hf`), or utterances containing OOVs can be skipped with `--ignore_oovs`. — [MFA docs](https://montreal-forced-aligner.readthedocs.io/en/latest/user_guide/workflows/alignment.html)
- aeneas claims robustness to misspellings, local rearrangements and noise, but notes large amounts of spurious text/audio may produce a wrong map. — [aeneas README](https://github.com/readbeyond/aeneas)
- In the Interspeech 2024 comparison, MMS/WhisperX were evaluated only on words they recognized correctly, so their numbers exclude ASR-error cases. — [arXiv 2406.19363](https://arxiv.org/html/2406.19363v1)

### Inferences
- Because the transcript here comes from Parakeet ASR (no verbatim fillers: "uh/um" are usually absent), fillers will be absorbed into neighboring word boundaries or blank frames; a `<star>`/wildcard or skip-arc aligner (torchaudio with star, CavaAlign-style) limits the damage. With a plain CTC Viterbi, expect the preceding/following word to stretch over the filler.
- Repeated words are fine when both are transcribed; if ASR collapsed a repetition, the neighbors stretch.
- Practical mitigations (inference): normalize numbers to words (num2words), strip punctuation, map unknown chars to wildcard, align in windows anchored on ASR segment timestamps, and fall back to the ASR timestamp when a word's alignment score is low or the duration is implausible.

### Gaps
- No quantitative study of aligner degradation versus ASR word error rate was found.
- No source measured filler-word behavior for torchaudio/ctc-forced-aligner/NFA specifically.
- Gentle's and NFA's OOV handling not documented in fetched pages (Gentle is Kaldi-based with a lenient design claim only).

## Q4: Is there a lightweight ONNX/CPU option for a Docker image already using onnxruntime?

### Takeaway
Yes: pre-exported ONNX CTC aligners run on onnxruntime + numpy without PyTorch. Licensing is the main constraint: MMS-based weights are CC-BY-NC, CavaAlign is AGPL-3.0, Parseh (wav2vec2-xlsr-53-english derived) is Apache-2.0 but heavy (~2.9 GB RAM).

### Cited Findings
- CavaAlign v1: ~16 MB ONNX, ORT + numpy + soundfile + num2words, 5 min in 12 s, 0.4 GB peak, flat memory via windows; AGPL-3.0; LibriSpeech read speech only tested. — [CavaAlign v1](https://huggingface.co/cava-reader/cavaalign-v1)
- Parseh aligners: Apache-2.0, int8 ONNX, NumPy + ONNX Runtime only; 30 s in 5.7 s, 2.9 GB RSS. — [parseh/aligner-en](https://huggingface.co/parseh/aligner-en)
- MMS-300M ONNX fp16 (631 MB) and the Deskpai `ctc_forced_aligner` ONNX path: CC-BY-NC-4.0 weights. — [tatsu020](https://huggingface.co/tatsu020/mms-300m-fa-onnx), [deskpai](https://huggingface.co/deskpai/ctc_forced_aligner)
- Parakeet-CTC ONNX exports are hosted by onnx-community and used by parakeet-rs, which exposes token-level (frame-level CTC) timestamps. — [parakeet-rs](https://docs.rs/crate/parakeet-rs/0.3.2/source/README.md)
- MFA 3.x is moving to `align_hf` with Hugging Face-format models, but still conda/Kaldi based. — [MFA docs](https://montreal-forced-aligner.readthedocs.io/en/latest/user_guide/workflows/alignment.html)

### Inferences
- Lowest-effort path (inference): reuse the ONNX Parakeet-CTC model's log-probs plus a numpy/numba CTC Viterbi over the existing transcript (no new model, no PyTorch). Boundary accuracy would then be limited by the CTC model's 80 ms encoder frame (FastConformer stride 8x of 10 ms; stated from general knowledge, not verified in fetched sources), which is coarser than wav2vec2's 20 ms; test before trusting.
- If finer resolution is needed: a wav2vec2/MMS 20 ms CTC ONNX model with a ~100-line Viterbi; choose a license-compatible checkpoint (Parseh Apache-2.0 is the permissive one found, but large and slow-ish).
- MFA gives the best reported accuracy but is the heaviest and slowest to deploy in a slim onnxruntime image.

### Gaps
- Accuracy of CavaAlign/Parseh on conversational speech not measured by independent sources (self-reported, read speech, noisy MFA reference).
- sherpa-onnx forced alignment: search found nothing.
- Frame stride of Parakeet-CTC and alignment quality from its log-probs: not verified.
