# NVIDIA-native word timestamps and alignment for Parakeet (NeMo, NFA, CTC) vs the ONNX route

## 1. NeMo `transcribe(..., timestamps=True)` for parakeet-tdt-0.6b-v2: what it gives and how accurate it is

### Takeaway
NeMo returns char, word and segment timestamps derived from the decoder's own frame alignment, quantised to one encoder frame (80 ms). No NVIDIA source gives a boundary-error number for it. The ONNX route only gives token-level timestamps on the same frame grid, so NeMo's advantage is convenience (word grouping), not a finer time resolution (inference).

### Cited Findings
- The v2 model card says passing `timestamps=True` enables char, word and segment timestamps (`output[0].timestamp['word'|'segment'|'char']`). It claims "accurate word-level timestamp predictions" but gives no timestamp metric, and the WER tables cover transcription only. — [HF nvidia/parakeet-tdt-0.6b-v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)
- The model card lists NeMo 2.2 as the runtime, `pip install -U nemo_toolkit["asr"]` after installing PyTorch, 16 kHz mono wav/flac input, and up to 24 minutes per pass. Listed GPUs are Ampere, Blackwell, Hopper and Volta. It states no Python version. — [HF model card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)
- NeMo docs: timestamps work for CTC, RNNT and TDT Parakeet decoders. Each entry has `start_offset` and `end_offset` as frame indices. Seconds = offset * 8 * `preprocessor.window_stride`, and the docs comment "80ms is duration of a timestamp at output of the Conformer." Segments split on punctuation (`.?!`) if the model emits punctuation. AED models are not yet supported. The docs report no accuracy numbers. — [NeMo ASR intro/timestamps docs](https://docs.nvidia.com/nemo-framework/user-guide/latest/nemotoolkit/asr/intro.html)
- The alternative path sets `compute_timestamps` and `preserve_alignments` in the decoding config, then calls `transcribe(return_hypotheses=True)`. — same NeMo docs
- FastConformer uses 8x depthwise-separable downsampling, which gives the 80 ms frame. — [HF parakeet-ctc-0.6b](https://huggingface.co/nvidia/parakeet-ctc-0.6b)
- A third-party C++ port (transcribe.cpp PR #93) found that NeMo's convention gives punctuation-only tokens zero duration. Without it, a comma's predicted duration pushed word ends up to 560 ms late. After matching NeMo, v2 word times deviate from the NeMo reference by at most 80 ms (mean 3.6 ms). v3 matched exactly. The PR was still open. — [transcribe.cpp PR #93](https://github.com/handy-computer/transcribe.cpp/pull/93)
- Known NeMo issues: timestamp failure on parakeet-tdt-1.1b ([#9549](https://github.com/NVIDIA-NeMo/Speech/issues/9549)) and `compute_rnnt_timestamps` failing with empty char offsets on very short audio ([#14427](https://github.com/NVIDIA-NeMo/Speech/issues/14427)). I saw only the search-result summaries, not the issue threads.
- onnx-asr advertises "token-level timestamps and log probabilities" and supports Python 3.11 to 3.14. It needs only NumPy and ONNX Runtime, with no PyTorch. — [istupakov/onnx-asr](https://github.com/istupakov/onnx-asr)
- A search summary of FA-Bench (arXiv 2609.32396) reports Parakeet's own word times sit on an 80 ms grid. It reports NeMo-FA with mean signed start error of about 47 ms and end error of about 65 ms. I could not read the PDF to verify any of this. — [FA-Bench](https://arxiv.org/pdf/2609.32396)

### Inferences
- If onnx-asr token timestamps come from the same TDT frame index times duration, they should match NeMo's up to the word grouping and the punctuation-duration handling. NeMo is probably not "better" on resolution. Both are limited to 80 ms steps, so about +/-40 ms of quantisation error at best. Nobody has tested this directly.
- The word-end drift bug in transcribe.cpp shows the main risk in TDT word timing is how you derive word ends from token durations (a trailing token or punctuation inflating the end). That is a post-processing choice, not a model limit. It is worth checking in onnx-asr's output.

### Gaps
- No NVIDIA-published word-boundary error (ms) for TDT native timestamps. The model card, docs and Canary-1B-v2 paper give none.
- I did not verify whether onnx-asr's timestamps equal NeMo's frame offsets, or whether it applies the zero-duration punctuation rule.
- The FA-Bench numbers are unverified (PDF unreadable, and the arXiv ID looks unusual), so treat them as a lead only.

## 2. NeMo Forced Aligner (NFA): models, formats, accuracy, speed, aligning external text

### Takeaway
NFA is Viterbi alignment of given text over CTC log-probabilities, and it can align text from any ASR. It supports CTC and hybrid models only (not pure transducers like parakeet-tdt-0.6b-v2). NVIDIA publishes no accuracy or speed figures for it, and its CTC frame rate is also 80 ms for Parakeet-class models.

### Cited Findings
- NFA supports QuartzNet, Citrinet, Conformer-CTC and hybrid CTC-transducer models (used in CTC mode). Pure transducer models are not supported. Only English has been tested. — [NFA docs](https://docs.nvidia.com/nemo-framework/user-guide/latest/nemotoolkit/tools/nemo_forced_aligner.html)
- It aligns the manifest's `text` field by default. With `align_using_pred_text=true` it uses the model's own transcript instead. So the reference text can come from a different ASR. — same NFA docs
- Outputs are CTM (token, word and segment levels) and ASS subtitles (token or word highlighting), plus a JSON manifest. Defaults are `save_output_file_formats=["ctm","ass"]` and `batch_size=1`. — same NFA docs
- The docs give no accuracy numbers. They suggest comparing against reference CTMs or inspecting in Gecko. They give no speed benchmarks but say 1+ hour audio is feasible, limited by memory. Options include `viterbi_device`, `transcribe_device`, `use_local_attention`, buffered chunked streaming and `minimum_timestamp_duration`, which can cause overlaps. — same NFA docs
- The Canary-1B-v2 / Parakeet-TDT-0.6B-v3 paper makes NFA with an auxiliary 600M Parakeet CTC model its timestamp method. It reports no ms boundary errors and says quantitative evaluation is future work. It recommends segment-level timestamps for translation output because word-level ones can be inaccurate there. — [arXiv 2509.14128](https://arxiv.org/html/2509.14128)
- A secondary overview claims NFA errors of about 20-120 ms across four languages. It is unreliable and unverified. — [Emergent Mind](https://www.emergentmind.com/topics/nemo-forced-aligner-nfa)
- The FA-Bench snippet above gives NeMo-FA about 47 ms start and 65 ms end mean signed error (unverified). — [FA-Bench](https://arxiv.org/pdf/2609.32396)

### Inferences
- NFA's resolution is still 80 ms for Parakeet-CTC (8x subsampling). It adds value through the known-text constraint and the CTC spike behaviour. CTC peaks tend to be sharp but sit at an offset from the true boundary, which fits the signed errors reported (inference, not verified).
- For aligning text from the existing TDT transcript, the viable setup is NFA or an equivalent Viterbi pass with a Parakeet CTC model. Mismatched text (punctuation, numerals, casing) needs normalising to the CTC vocabulary first.

### Gaps
- No NVIDIA figures for NFA accuracy or speed (RTF).
- No head-to-head of NFA vs TDT native timestamps on the same audio.

## 3. Parakeet CTC variants and ONNX exports

### Takeaway
nvidia/parakeet-ctc-0.6b (and 1.1b) are pure CTC FastConformer models suited to Viterbi alignment, and ONNX exports exist. The model cards say nothing about timestamps or forced alignment.

### Cited Findings
- nvidia/parakeet-ctc-0.6b is FastConformer-CTC XL, about 600M parameters, 8x downsampling, SentencePiece Unigram vocab of 1024, trained on 64K hours of English. Greedy WER is 1.87% on LibriSpeech test-clean and 16.30% on AMI. Its card does not mention timestamps. — [HF](https://huggingface.co/nvidia/parakeet-ctc-0.6b)
- istupakov/parakeet-ctc-0.6b-onnx was exported with NeMo `model.export()` into `model.onnx` plus `vocab.txt` (blank `<blk>` appended last). It loads in onnx-asr as `nemo-parakeet-ctc-0.6b`. Licence is CC-BY-4.0. — [HF istupakov](https://huggingface.co/istupakov/parakeet-ctc-0.6b-onnx)
- Another ONNX export, onnx-community/parakeet-ctc-0.6b-ONNX, exists, with an ONNX folder of about 7.2 GB per a search summary. — [HF onnx-community](https://huggingface.co/onnx-community/parakeet-ctc-0.6b-ONNX/tree/main/onnx)
- istupakov also publishes parakeet-tdt-0.6b-v3 ONNX. — [HF](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx)
- A search summary says Parakeet TDT-CTC hybrids give timestamps from the TDT decoder, and the CTC decoder gives text only (secondary source, unverified). — web search result
- A community note says Parakeet CTC models use BPE tokens on 80 ms frames, "no better than Parakeet's own times" (anecdotal GitHub issue). — [scagood issue #32](https://github.com/scagood/parakeet-tdt-0.6b-v3-fastapi-openai/issues/32)

### Inferences
- With the istupakov CTC ONNX you could run Viterbi forced alignment yourself in NumPy on the log-probs (the model outputs per-frame logits). This needs no NeMo, but you would write the aligner (about 100 lines, e.g. CTC trellis as in torchaudio's forced_align). I did not verify that onnx-asr exposes raw log-probs for the CTC model (the README says it can return log probabilities).
- I did not check whether a parakeet-ctc-1.1b ONNX export exists. The 1.1b card and exports were not fetched.

### Gaps
- Files, sizes and quantisation of the istupakov CTC repo were not listed on the page.
- I did not verify the 1.1b CTC card or its ONNX exports.

## 4. Decoding-derived (TDT/RNN-T) vs CTC-alignment timestamps

### Takeaway
Both are quantised to 80 ms frames for Parakeet. TDT timestamps are a by-product of decoding the model's own text, so they inherit its emission timing and duration-prediction noise. CTC Viterbi aligns any given text and uses a constrained path, but CTC emits peaky spikes that need not coincide with word boundaries. No published ms comparison on the same data exists in what I found.

### Cited Findings
- TDT jointly predicts a token and its duration, so frame skips give timing directly. The v2 card does not describe how word times are derived. — [HF v2 card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)
- NFA uses Viterbi over CTC log-probs against reference text. — [NFA docs](https://docs.nvidia.com/nemo-framework/user-guide/latest/nemotoolkit/tools/nemo_forced_aligner.html)
- NVIDIA chose NFA with an auxiliary CTC model rather than TDT durations for Canary-1B-v2 timestamps. It cited the instability of "soft" attention or multitask timestamps as motivation, per a search summary of the paper (not confirmed in the HTML section I read). — [arXiv 2509.14128](https://arxiv.org/html/2509.14128)
- TDT word ends can be inflated by trailing punctuation token durations (see PR #93 above). — [transcribe.cpp PR #93](https://github.com/handy-computer/transcribe.cpp/pull/93)

### Inferences
- Choosing NFA for Canary suggests NVIDIA trusts CTC alignment over decoder-derived timing at least for AED models. That is not evidence that it beats TDT for Parakeet.
- Expect both within a couple of frames of each other, with CTC Viterbi giving a more consistent start-vs-end bias. For better than 80 ms precision you need a frame-rate-finer or phoneme-level aligner such as MFA or wav2vec2 CTC at 20 ms (outside this scope).

### Gaps
- No same-audio, ground-truth comparison of TDT native vs CTC-NFA for Parakeet found. It would have to be measured on your own data.

## 5. Install cost and compatibility: NeMo vs the existing onnx-asr setup

### Takeaway
NeMo needs PyTorch and a large dependency stack, and its tested stack is Python 3.13. I found no statement of Python 3.14 support. onnx-asr runs on Python 3.11-3.14 with only NumPy and ONNX Runtime.

### Cited Findings
- NeMo Speech requires Python 3.12 or later and PyTorch 2.7 or later. The tested and container stack is Python 3.13, PyTorch 2.12, CUDA 12.6/13.2. Extras are `asr`, `tts`, `audio`, `speechlm2` and `all`. — [NeMo install docs](https://docs.nvidia.com/nemo/speech/latest/starthere/install.html)
- On Linux you choose exactly one of the `cu13` or `cu12` extras, otherwise you get the generic PyPI PyTorch wheel. CUDA is required for training, and "CPU-only inference is possible but slow." Package size is not stated. Windows and macOS are not mentioned. — same install docs
- onnx-asr: Python 3.11 to 3.14, dependencies are NumPy and ONNX Runtime (no PyTorch, Transformers or FFmpeg). Install is `pip install onnx-asr[cpu,hub]`. — [onnx-asr](https://github.com/istupakov/onnx-asr)
- v2 model card: at least 2 GB RAM to load the model. — [HF v2 card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)

### Inferences
- A NeMo install typically pulls PyTorch plus many dependencies, on the order of several GB. I did not measure this. A CPU-only PyTorch wheel would be smaller.
- On Python 3.14, NeMo is risky: it is untested per the docs, and its heavy dependencies (PyTorch, numba and similar) often lag new Python releases. A 3.13 virtualenv is the safe route (inference).
- The cheapest accurate route is to keep onnx-asr and add a CTC Viterbi pass (istupakov CTC ONNX plus a small aligner). NFA itself would need NeMo and PyTorch for little gain at the same 80 ms resolution.

### Gaps
- No measured install size and no confirmation of NeMo on Python 3.14. I did not check `requires-python` in the NeMo pyproject.
- NeMo release notes about timestamps were not retrieved. I did not find the version in which `timestamps=True` was introduced (the v2 card implies NeMo 2.2 or later).
