# Cut-accurate word boundaries and filler removal when ASR word timestamps are approximate

## 1. How do editors get precise cut points (snapping, VAD, padding, crossfades): typical parameters

### Takeaway
Tools that publish parameters use padding (auto-editor: 0.2 s margin per side) and short fades (a few ms to about 30 ms) at the cut. The only per-word ASR times with published accuracy numbers are about 20-50 ms for good forced aligners, so a cut pipeline should refine the ASR boundary acoustically (energy minimum or zero crossing) and then apply a short fade. I found no public documentation of how Descript, Recut or Gling choose cut points internally.

### Cited Findings
- auto-editor's `--margin` pads each kept section; the default is 0.2 s per side, and start and end can differ (e.g. `--margin 0.3s,1.5sec`). Its silence threshold defaults to 4%, or can be given in dB (e.g. -19dB). — [auto-editor README](https://github.com/wyattblue/auto-editor)
- I found no crossfade or click-suppression option in auto-editor's docs; the search turned up none. — [auto-editor README](https://github.com/wyattblue/auto-editor)
- A DaVinci Resolve silence-removal guide says a higher threshold removes soft syllables or breathy words, and that cleanup can stop clicks but cannot restore a clipped consonant. This describes Resolve, not auto-editor. — [DaVinci Resolve Club](https://davinciresolveclub.com/remove-silence-davinci-resolve.md)
- Descript's blog says dialogue edits want much shorter crossfades than music, and that the app applies very short microfades at edit boundaries by default. No ms value was found. — [Descript blog](https://descript.com/blog/article/crossfade-audio-what-crossfade-is-and-how-to-edit-it)
- DAWs expose "snap edits to zero crossings" (Logic Pro, WaveLab, Audition). Zero crossing alone does not guarantee a clean join if the waveforms on either side differ. — [Logic Pro help](https://help.apple.com/logicpro/mac/10.1/en.lproj/lgcp76a73399.html), [WaveLab](https://archive.steinberg.help/wavelab_pro/v12/en/wavelab/topics/audio_files_editing/zero_crossing_c.html), [iTechGuides](https://www.itechguides.com/understanding-fade-in-and-fade-out-in-audio-a-comprehensive-guide/)
- A music-production study guide gives 5-50 ms crossfades for percussive material, and a forum notes default quick-fades as low as 1 ms. — [Fiveable](https://fiveable.me/music-production-and-recording/unit-8/crossfades-transitions/study-guide/sMZVrSuab6Y40Bw0), [Creative COW](https://creativecow.net/?p=1041746)
- The browser-use "video-use" tool applies a 30 ms fade-in and fade-out to every extracted segment. It claims waveform discontinuities "typically need 10-20 ms to settle" without a source. It is a code-tool doc, not a psychoacoustic source. — [instagit video-use](https://instagit.com/browser-use/video-use/how-30ms-audio-fade-rule-prevents-pops.md)
- WhisperX cuts over-long VAD segments at the point of minimum VAD activity inside the allowed interval. This is the same "cut at the quietest point" idea, and it comes from a secondary summary. — [Emergent Mind WhisperX](https://www.emergentmind.com/topics/whisperx)
- CrisperWhisper splits each pause evenly between the two neighbouring words, capped at 160 ms. Pauses longer than that are treated as real pauses. — [CrisperWhisper paper](https://arxiv.org/html/2408.16589v1)

### Inferences
- Suggested starting recipe (my synthesis, not a sourced standard):
  1. Take the word start and end from the aligner.
  2. Search a window of about +/-40-80 ms (near the 80 ms Parakeet frame, see Q5) for the frame with minimum RMS energy, computed on 5 ms hops, to land in a pause or low-energy trough.
  3. Snap to the nearest zero crossing.
  4. Apply a 5-15 ms equal-power crossfade, or a 10-30 ms linear fade on each side.
  5. For fillers adjacent to speech, bias the cut toward the filler side so no neighbouring phoneme is clipped.
- Dialogue fade lengths of roughly 5-30 ms are consistent across the weak sources, but none is authoritative. Tune by ear.

### Gaps
- No documentation of Descript, Recut or Gling cut-point algorithms or padding values was found.
- No authoritative source gives an ms crossfade value for dialogue edits.

## 2. Perceptually acceptable word-boundary error for cutting

### Takeaway
Auditory gap-detection thresholds are about 3-5 ms. That is an inference-only anchor for click audibility, because gap thresholds measure silence between sounds, not splice artifacts. The practical limit is clipped phonemes, which depends on speech content, not on a perceptual threshold. I found no psychoacoustic study of the audibility of edit errors in speech.

### Cited Findings
- Young normal-hearing listeners typically detect gaps of about 3-5 ms on a first attempt. — [Hearing Health Matters](https://hearinghealthmatters.org/pathways/2022/part-1-gap-detection-the-past-present-and-future/)
- Wideband-noise gap threshold is about 3 ms, with 1-3 ms cited as the normal-hearing limit. — [UCL temporal resolution lecture](https://www.phon.ucl.ac.uk/courses/spsci/audper/Temporal%20resolution.pdf)
- Thresholds rise when the markers around the gap differ in frequency, which is more typical of natural speech. — [Smith et al. 2008](https://trainorlab.mcmaster.ca/publications/SmithEtAl2008), [medRxiv](https://medrxiv.org/content/10.1101/2020.07.21.20159160v1.full)

### Inferences
- A cut error of tens of ms is far above the gap threshold, so a mis-timed boundary is audible as a clipped consonant or a leftover bit of filler. This is why acoustic refinement and fades matter more than the fade shape.
- A filler such as "um" lasts hundreds of ms and sits in or next to pauses, so errors of +/-20-40 ms are probably tolerable if the cut lands in the filler or pause and not inside a neighbouring word. This is untested.

### Gaps
- No peer-reviewed source on the audibility of splice clicks or clipped phonemes in edited speech.

## 3. Reconciling segment-level (VAD) transcript with word timings

### Takeaway
Use segments as hard time constraints and align the segment text to the audio within each segment. WhisperX does this by VAD pre-segmentation followed by wav2vec2 forced alignment. I found no source describing a dynamic-programming scheme for matching Parakeet's word-level text to segment text, so that part is my design.

### Cited Findings
- WhisperX pre-segments with VAD, transcribes, then aligns with a language-specific wav2vec2 phoneme model. VAD "Cut & Merge" reduces hallucination and repetition. — [WhisperX paper](https://emergentmind.com/papers/2303.00747), [WhisperX repo](https://github.com/m-bain/whisperX)
- WhisperX leaves words with characters missing from the aligner dictionary (e.g. "2014.", "£13.60") with no timing. It handles overlapping speech poorly. — [WhisperX repo](https://github.com/m-bain/whisperX)
- A secondary summary reports WhisperX word-segmentation precision/recall of 84.1/60.3 on AMI and 93.2/65.4 on Switchboard (unverified against the paper). Recall is the weak side, so words go missing more often than they are placed wrongly. — [Emergent Mind](https://www.emergentmind.com/articles/2303.00747)
- NeMo can return word, character and segment timestamps via `transcribe(..., timestamps=True)` for CTC, RNNT and TDT Parakeet models, with an 80 ms output frame. — [NeMo ASR docs](https://docs.nvidia.com/nemo-framework/user-guide/26.02/nemotoolkit/asr/intro.html)
- NVIDIA model cards warn Parakeet may occasionally repeat or omit words. A user reports parakeet-tdt-0.6b-v3 dropping full sentences. — [NGC model card](https://catalog.ngc.nvidia.com/orgs/nvidia/nemo/models/parakeet-tdt_ctc-110m/v1/model-card/safety-and-security), [HF discussion](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3/discussions/42)

### Inferences
- Proposed design (inference):
  1. Treat each SRT segment `[s,e]` as the only window in which its words may live.
  2. Forced-align the segment text on the audio slice `[s-pad, e+pad]`.
  3. Run a monotonic edit-distance (Needleman-Wunsch) between the aligner's words and the Parakeet word list, normalised for case and punctuation.
  4. Mark matches as confident. Mark unmatched insertions or deletions as dropped or hallucinated, and clamp times to the segment.
- Words with near-zero duration (CrisperWhisper removes tokens under about 50 ms) or long runs of equal timestamps flag dropped or hallucinated words.

### Gaps
- No documented DP-based reconciliation of segment-level and word-level transcripts was found.

## 4. Do ASR models transcribe "uh/um"? How are fillers detected?

### Takeaway
Standard ASR (Whisper, many commercial APIs) tends to drop fillers, and I found no source confirming how Parakeet behaves; it must be tested on your own audio. If fillers are absent, use CrisperWhisper, a Whisper filler prompt, or an acoustic filler detector.

### Cited Findings
- No source confirms whether Parakeet TDT keeps or drops "um" and "uh". A search found none; the only Parakeet-related notes are the omission warnings above. — see Q3 sources
- Whisper eliminates many fillers. — [Wagner et al. 2024, AphasiaBank](https://aphasia.talkbank.org/publications/2024/Wagner24.pdf)
- Official verbatim evaluations remove filled pauses before scoring, which can hide the loss. A 2025 paper fine-tuned Whisper to keep fillers and reports up to 11% relative WER improvement from explicit filled-pause labels. — [arXiv 2506.04076](https://arxiv.org/html/2506.04076v2)
- AssemblyAI excludes disfluencies by default unless a disfluency option is enabled. — [AssemblyAI changelog](https://changelog.assemblyai.com/disfluency-timestamps-improved-2)
- CrisperWhisper (fine-tuned Whisper large-v2) transcribes fillers and uses a tokenizer change that makes each space its own token, so DTW can detect pauses. Training data included AMI and PodcastFillers. WER on AMI is 9.72 against 16.82 for Whisper. — [CrisperWhisper paper](https://arxiv.org/html/2408.16589v1)
- CrisperWhisper word segmentation (collar 0.2 s): F1 84.7 synthetic and 79.5 noisy, against WhisperX 76.7 and 59.0 and Whisper-timestamped 74.7 and 68.3. Its filler-detection numbers are only in figures. A faster-whisper conversion is listed as cc-by-nc-4.0, so check the licence. — [CrisperWhisper paper](https://arxiv.org/html/2408.16589v1), [PromptLayer](https://www.promptlayer.com/models/fastercrisperwhisper)
- PodcastFillers: 35K annotated fillers plus 50K other events. The VAD + ASR candidate pipeline plus classifier beats keyword spotting. A transcription-free ICASSP 2023 model (S4 + neural semi-CRF) improves F1 by 6.4% (segment) and 3.1% (event). Code is in the gzhu06/PodcastFillers_Utils repo. — [Zhu et al. 2022](https://arxiv.org/abs/2203.15135), [Adobe Research](https://research.adobe.com/publication/transcription-free-filler-word-detection-with-neural-semi-crfs)
- Whisper prompting with filler examples (e.g. "Umm, let me think like, hmm... Okay, here's what I'm, like, thinking.") is a reported workaround. It is anecdotal, it needs examples not instructions, and it can cause repetition. — [Whisper HF discussion](https://huggingface.co/spaces/openai/whisper/discussions/30), [OpenAI community](https://community.openai.com/t/how-to-avoid-hallucinations-in-whisper-transcriptions/125300)

### Inferences
- Plan: run a 5-minute test clip through Parakeet and check whether fillers appear. If they don't, run a second pass for filler detection (CrisperWhisper, or Whisper with a filler prompt), and cut only filler spans that the detector marks inside the gaps between Parakeet words.
- Filler detection can be restricted to gaps and low-confidence regions between aligned words, which cuts false positives.

### Gaps
- No Parakeet-specific filler benchmark.
- CrisperWhisper filler-detection F1 values are not in the paper text.

## 5. Measuring alignment quality without ground truth

### Takeaway
Agreement between two independent aligners is the best-supported proxy. Energy checks and confidence scores are my inferences.

### Cited Findings
- Parakeet timestamps are quantized at 80 ms (8x subsampling). NVIDIA gives no timestamp error figure. A Canary paper notes delayed duration emission can distort word start and end times. — [NeMo docs](https://docs.nvidia.com/nemo-framework/user-guide/26.02/nemotoolkit/asr/intro.html), [Canary paper](https://arxiv.org/pdf/2509.14128v2)
- Montreal Forced Aligner on TIMIT, word level (secondary summary of Rousso et al. 2024): 41.6% of boundaries within 10 ms, 72.8% within 25 ms, 89.4% within 50 ms, mean error 21.9 ms, median 12.5 ms. MFA beats WhisperX and MMS at every threshold. MMS reaches 75.7% within 50 ms. — [Emergent Mind MFA](https://www.emergentmind.com/topics/montreal-forced-aligner-mfa)
- A 2026 paper, "Montreal Forced Aligner and the state of speech-to-text alignment in 2026" (McAuliffe et al.), reports on the same topic, but I could not read its numbers because the PDF would not extract. — [arXiv 2606.18466](https://arxiv.org/pdf/2606.18466)

### Inferences
- Parakeet word boundaries probably carry up to roughly +/-40 ms of quantization error on top of model error. This is unmeasured.
- Quality checks (my proposals):
  1. Compare Parakeet and MFA/wav2vec2 boundaries per word and flag words with disagreement over 50 ms.
  2. Check that RMS energy at the proposed cut is a local minimum, and that the filler span has voiced energy.
  3. Reject words whose duration is under 50 ms or over a plausible maximum.
  4. Use token log-probabilities where the decoder exposes them.

### Gaps
- No measured Parakeet TDT timestamp error.
- No source on unsupervised alignment-quality scoring beyond the aligner-agreement idea.
