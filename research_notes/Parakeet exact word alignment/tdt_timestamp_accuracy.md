# Accuracy and limitations of Parakeet-TDT word/token timestamps

Note on research coverage: ~17 tool calls. Page/PDF text was read through a summarizing fetcher or pdftotext; where only a summary was available it is flagged. No published p50/p90 or %-within-X distribution for parakeet-tdt-0.6b-v2/v3 word boundaries was found beyond FA-Bench (MAE and F1@20ms/150ms, which model version unspecified).

## How are TDT token/word timestamps defined (emission frame, 80 ms, duration prediction), and why are ends biased?

### Takeaway
A TDT token's timestamp is the encoder frame index at which the token was emitted (80 ms grid = 10 ms feature stride x 8x subsampling); the predicted duration only decides how many frames to skip afterwards, and word end is derived from the last token's frame, not from acoustic offset. So the grid is 80 ms and ends are structurally imprecise. The sign of any bias is not documented by NVIDIA; the only quantitative TDT-family evidence found is FA-Bench (below).

### Cited Findings
- TDT paper: a joint network gives two separately normalized distributions (token, duration; duration = number of input frames the token covers); at inference it "skip[s] input frames guided by the predicted duration"; up to 2.82x faster ASR inference. — [Xu et al., arXiv 2304.06795 (abstract)](https://arxiv.org/abs/2304.06795)
- FastConformer uses 8x depthwise-conv subsampling (256 channels). — [NeMo ASR models docs](https://docs.nvidia.com/nemo-framework/user-guide/latest/nemotoolkit/asr/models.html)
- NeMo converts frame offsets to seconds as `start = start_offset * window_stride * subsampling_factor` (and same for end); word start = first sub-token's `start_offset`, word end = last sub-token's `end_offset`; trailing punctuation extends the previous word's `end_offset`. No constant offset or "+1 frame" correction in this code (per fetcher summary of the file). — [NeMo timestamp_utils.py](https://raw.githubusercontent.com/NVIDIA-NeMo/NeMo/main/nemo/collections/asr/parts/utils/timestamp_utils.py)
- Greedy TDT hypotheses store token *start* (emission) frames; TDT beam search stored *end* times (timestep + duration). Mixing the semantics made beam-search word timestamps ~160 ms (4 frames at 40 ms/frame in that PR's model, i.e. a 4x-subsampling model, not v2/v3's 80 ms) later than greedy; `_compute_offsets_tdt` assumed start semantics. PR #14912 opened 2025-10-10, closed 2026-09-01 saying both fixes are in main (via PR #16098, about keeping TDT durations under `advance_mask` in batched greedy decoding; fetcher could not confirm the exact code in main). Users still reproduced it Jan 2026. — [NeMo PR 14912](https://github.com/NVIDIA-NeMo/NeMo/pull/14912)
- Transformers' Parakeet processor sets TDT punctuation start and end to the end of the previous character token (as TDT post-processing). — search-result snippet of a local copy of transformers `processing_parakeet.py` (not primary; low confidence)
- Related paper (Canary timestamp tokens, not TDT) says a time-token transducer approach "may delay the duration emission which leads to inaccurate word-level start and end timestamps" (not measured there). — [arXiv 2505.15646](https://arxiv.org/html/2505.15646v1)
- Comparable RNN-T finding: AssemblyAI's Universal-1 (Conformer RNN-T, 600M) raw word timestamps were "slightly biased"; they applied a constant -65 ms offset (median bias over a data subset). Same paper: bidirectional encoder context is essential (streaming encoder gave "significant delays"); greedy decoding "may be more beneficial for timestamp accuracy than beam search". Greedy decoding emits up to 5 tokens/frame there. — [Anatomy of Industrial Scale Multilingual ASR, arXiv 2404.09841 sec 4.7](https://arxiv.org/pdf/2404.09841)
- FA-Bench lists Parakeet-TDT on a coarse 80 ms timestamp grid. It argues a system on an 80 ms grid is capped near F1 ~0.5 at 20 ms tolerance, since only ~half of reference boundaries fall within 20 ms of an 80 ms step. — [FA-Bench, arXiv 2609.32396v2 (8 Oct 2026)](https://arxiv.org/pdf/2609.32396)

### Inferences
- (Inference) Because an emitted token lands on a frame where the encoder first "commits", and ends are taken as next-token-less frame (last token frame + 1 frame in NeMo's end_offset convention, not verified), word end time = roughly emission frame of last subword, which usually precedes the true acoustic end (trailing phones of the last subword, release, decay) - so ends are likely systematically short/early and starts likely biased by up to ~1 frame. Not verified by a signed-error measurement for Parakeet in any source I found.
- (Inference) Word duration from TDT (end - start) is not a reliable duration; use start-to-next-start for continuous speech.
- (Inference) Emission-frame semantics plus the greedy "start" vs beam "end" mismatch implies you should use greedy decoding for timestamps.

### Gaps
- No NVIDIA statement of whether emission frame leads/lags acoustic onset; no signed-bias figure for TDT. Whether the "-1 frame"/"end_offset" convention applies to v2/v3 in the HF/NeMo release was not verified in code.
- TDT durations in v2/v3 (0-4 frame set) not confirmed from a primary source here.

## Published or community measurements of word-boundary error

### Takeaway
Only one benchmark found with Parakeet-TDT numbers: FA-Bench (Oct 2026): word-boundary MAE ~77-81 ms, F1@20 ms 0.18-0.19, with a small signed bias but far worse than forced aligners (MFA 21-36 ms MAE). No %-within-20/50/100 or p90 for Parakeet found. Model version (v2 vs v3) is not stated in the extracted text.

### Cited Findings
- FA-Bench Table 1, Track 2 ("the ASR times its own words"), Parakeet-TDT row, MAE ms / F1@20ms / WER: TIMIT clean 79.3 / .18 / 2.4; TIMIT noisy 77.1 / .18 / 3.5; Buckeye clean 80.7 / .19 / 11.0; Buckeye noisy 80.5 / .18 / 15.3. Ground truth: human-annotated TIMIT and Buckeye. F1 counts a boundary as a hit only if both adjacent words match and time within tolerance; the two utterance edges included. — [FA-Bench](https://arxiv.org/pdf/2609.32396)
- Same table, for context (MAE ms, F1@20 TIMIT clean): MFA 21.8/.64 and Olign API 18.2/.78 (forced aligners given reference transcript); WhisperX 37.2/.18; NeMo-FA (Conformer CTC checkpoint) 47.4/.17; ASR-own timestamps: Whisper 148.0/.10, CrisperWhisper 33.5/.42, ElevenLabs Scribe v2 32.1/.17, Deepgram 67.6/.21, AssemblyAI 47.9/.24, Azure 64.4/.14. Parakeet->Olign two-step: 18.2/.75. — [FA-Bench](https://arxiv.org/pdf/2609.32396)
- FA-Bench Table 3 (F1@20 ms, Buckeye clean, Parakeet, 80 ms grid): interior boundaries both words matched (M2I) .23; one matched (M1I) .15; utterance begin (M1B) .22; utterance end (M1E) .04; other .08. Noisy: .23/.16/.23/.03/.09. Parakeet's utterance-end boundary F1 of 0.04 is the weakest category. Across Track 2 systems, utterance-end F1 is 0.18 lower than begin and 0.17 lower than internal. — [FA-Bench](https://arxiv.org/pdf/2609.32396)
- FA-Bench Fig. 1 plots mean signed word start/end error; Parakeet is plotted near the small-error region (labelled between roughly 5-10 ms on axis; plot text garbled, exact coordinates not recoverable). Paper states Whisper ~150 ms early, 7 of 8 commercial APIs start words late (3 by >50 ms); Parakeet is not named among the large-bias systems in extracted text. — [FA-Bench](https://arxiv.org/pdf/2609.32396)
- Universal-1 paper: against MFA-derived reference on a diverse set, NeMo Parakeet RNN-T 600M beat Parakeet CTC 600M on word-timestamp accuracy; Universal-1 beat both. Numeric values only in Figure 6 (not extractable). — [arXiv 2404.09841](https://arxiv.org/pdf/2404.09841)
- Granary (Parakeet-TDT decoder timestamps used for segment-level alignment) reported as high quality; no word-level ms error given. — search-result snippet of [Granary arXiv 2505.13404](https://arxiv.org/pdf/2505.13404)
- Canary-1B-v2 / Parakeet-TDT-0.6B-v3 paper: Canary-1B-v2 gets timestamps from NeMo Forced Aligner with an auxiliary CTC model ("reliable segment-level timestamps"), implying the NVIDIA recommendation for precise word times is forced alignment, not TDT emission. — [arXiv 2509.14128](https://arxiv.org/pdf/2509.14128)
- Canary-style timestamp model, for scale: avg start diff 55 ms, end diff 66 ms (ranges 22-127 ms across languages) vs NFA-derived reference (ASR); not TDT. — [arXiv 2505.15646](https://arxiv.org/html/2505.15646v1)

### Inferences
- (Inference) F1@20 = 0.18 is close to the ~0.5 x match-rate cap for an 80 ms grid; practical expectation: median error ~ a few tens of ms up to ~one frame, with a long tail (MAE ~80 ms implies heavy tail), roughly 40-60% within 50 ms is a guess and unsourced.
- (Inference) For sub-50 ms boundaries, use Parakeet text + forced alignment (MFA/NFA/Olign style), as FA-Bench P->Olign shows (MAE 18 ms).

### Gaps
- No percentiles, no %-within-X for Parakeet; no v2 vs v3 separation; no independent community blog with ms numbers found (searches returned none).

## What NVIDIA says (model cards, NeMo docs, release notes)

### Takeaway
NVIDIA advertises "accurate word-level timestamps" for v2 and word- and segment-level for v3, enabled via `timestamps=True` (char/word/segment), but gives no accuracy figures, frame duration, or bias caveats on the cards.

### Cited Findings
- v2 model card: key feature "Accurate word-level timestamp predictions"; example reads `output[0].timestamp['word']`; comment "by default, timestamps are enabled for char, word and segment level". No subsampling/frame duration stated. — [HF nvidia/parakeet-tdt-0.6b-v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)
- v3 model card: "Accurate word-level and segment-level timestamps"; 25 European languages with automatic language detection; no accuracy numbers. — [HF nvidia/parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
- NVIDIA NIM/Riva release notes: Parakeet 0.6b TDT NIM uses chunked inference that can give transcripts differing from NeMo; Vietnamese CTC variant may produce inaccurate timestamps (snippet from search; not verified on page). — [Riva NIM release notes](https://docs.nvidia.com/nim/riva/asr/latest/release-notes.html)

### Inferences
- (Inference) 80 ms/frame follows from 10 ms preprocessor stride x 8 subsampling (both sourced above), but the model cards themselves do not state it.

### Gaps
- NeMo timestamp tutorial/docs page not retrieved; no release-note statement about timestamp accuracy located.

## onnx-asr (istupakov, v0.12) timestamp production and resolution/offset issues

### Takeaway
onnx-asr reimplements greedy TDT decoding: token timestamp = encoder frame `t` at emission x 0.01 s x subsampling_factor (default 8) = 80 ms resolution, with no offset correction. It gives token-level (not word-level) timestamps; word grouping and VAD offset behavior must be checked in source.

### Cited Findings
- README: "Can return token-level timestamps and log probabilities"; supports Parakeet v2 (En) / v3; max audio length for most models 20-30 s, use VAD for longer. — [onnx-asr GitHub](https://github.com/istupakov/onnx-asr)
- Source (asr.py): `window_step = 0.01`; seconds = `window_step * subsampling_factor * indices`; no constant offset added; absolute from start of the provided audio. Transducer loop: non-blank emission appends `timestamps.append(t)`; if predicted `step > 0`, `t += step`; elif blank or `emitted_tokens == max_tokens_per_step`, `t += 1`. — [asr.py](https://raw.githubusercontent.com/istupakov/onnx-asr/main/src/onnx_asr/asr.py)
- Source (models/nemo.py): TDT step splits joint output into token logits `output[:vocab_size]` and duration `int(output[vocab_size:].argmax())`; `max_tokens_per_step` default 10; `subsampling_factor` default 8; encoder lengths `(features_lens - 1)//8 + 1`; features at 10 ms step. — [nemo.py](https://raw.githubusercontent.com/istupakov/onnx-asr/main/src/onnx_asr/models/nemo.py)
- Timestamps are token-level (subword), so word start/end must be built by the caller; the first subword of a word gives start, and there is no end timestamp per token (only emission frames). (Derived from code above: only `timestamps` list of emission frames is returned.)
- CTC models in the same code: timestamp = first frame where argmax token changes (non-blank). — asr.py above
- Issue #115 (onnx-asr): Parakeet TDT timestamps work; Canary 1B v2 (AED) returns none; requests parsing timestamp tokens. — [issue 115 mirror](https://github-users.yhajoa.workers.dev/istupakov/onnx-asr/issues/115)
- Search found no onnx-asr issue about timestamp accuracy/offset for Parakeet.

### Inferences
- (Inference) The greedy loop matches NeMo greedy TDT (start/emission semantics), so the NeMo beam-search 160 ms issue does not apply; onnx-asr has no beam search for TDT per README ("greedy search decoding").
- (Inference) Resolution is exactly 80 ms: each token time is a multiple of 0.08 s; onnx-asr does not compute word ends.
- (Inference) Whether onnx-asr's feature extraction pads/centers frames (affecting the 0-frame alignment with audio, up to ~half a 10 ms window) was not checked.

### Gaps
- The README usage guide on `with_timestamps()` and the v0.12 changelog were not read; exact word-grouping helpers unknown.

## Effect of VAD (silero) segmentation on absolute timestamps

### Takeaway
Token timestamps from the ASR are relative to each (padded) VAD segment's start; to get absolute time, add the segment start. In onnx-asr, VAD results carry absolute segment start/end (from sample indices) but whether token timestamps are shifted could not be confirmed from the code excerpt.

### Cited Findings
- onnx-asr vad.py: padding `speech_pad = int(speech_pad_ms * sample_rate // 1000)`; segments yielded as `max(cur_start - speech_pad, 0), min(cur_end + speech_pad, waveform_len)`; `recognize_batch` yields `start / sample_rate, end / sample_rate, res.text, res.timestamps, res.tokens, res.logprobs`, i.e. segment start/end are absolute seconds, ASR `timestamps` passed through unchanged (fetcher: segment start not visibly added to them). — [vad.py](https://raw.githubusercontent.com/istupakov/onnx-asr/main/src/onnx_asr/vad.py)
- Over-long segments are split by max speech duration and padded on outer edges. — vad.py above
- Chunk-offset bugs are a known class: NeMo had a diarization-chunk bug where the offset was added to already-shifted global timestamps, causing cumulative forward drift (per search snippet of a NeMo PR mirror, unverified). — [NeMo PR 15701 mirror](https://github.wyh1030873310.workers.dev/NVIDIA-NeMo/NeMo/pull/15701)
- Universal-1 (chunked greedy RNN-T): local chunk timestamps are made global by adding per-chunk offsets, then bias correction. — [arXiv 2404.09841](https://arxiv.org/pdf/2404.09841)

### Inferences
- (Inference) With silero padding (speech_pad_ms) the segment start already includes padding; add that padded start (not the raw speech start) to relative token times. Silero's own boundaries are at 32 ms (512-sample) window granularity at 16 kHz (from general knowledge of Silero, not sourced here), adding up to ~±30 ms uncertainty to segment start, but this only matters if one uses VAD time as the offset; using the padded sample index consistently cancels it.
- (Inference) Cutting mid-word at VAD boundaries distorts the first/last tokens' emission frames (edge words are the hardest, cf. FA-Bench utterance-end F1 .04 for Parakeet).

### Gaps
- Must test empirically whether `res.timestamps` in `recognize_vad` are segment-relative or absolute in onnx-asr v0.12; no issue/doc confirming.
- No measurement of silero-induced timestamp error for Parakeet found.
