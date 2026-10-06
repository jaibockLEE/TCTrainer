# Pronunciation & Tone Practice: What to Reuse (research, Oct 2026)

Scope: on-device pitch tracking + tone classification + optional syllable recognition for a React/TS PWA (iPhone Safari incl. home-screen mode, Android Chrome), static hosting on Cloudflare Pages, $0/month.

**Bottom line:** no ready-made, permissively licensed, browser-ready Mandarin *tone classifier for learner speech* exists. The proven pattern (SpeakGoodChinese, Praat-based teaching) is **F0 extraction → semitone normalization → compare to model contour / rule templates**, which is cheap and works on every phone. Reuse a small MIT-licensed pitch detector, port the *ideas* (not the GPL code) of SpeakGoodChinese 3, and keep ML (a tiny ONNX tone model, sherpa-onnx keyword spotting) as later upgrades.

---

## 1. Browser pitch detection libraries

| Library | Method | License | Maintenance | Notes for speech |
|---|---|---|---|---|
| [pitchy](https://github.com/ianprime0509/pitchy) | McLeod Pitch Method (MPM) | 0BSD in repo (MIT in [npm metadata](https://registry.npmjs.org/pitchy)) | v4.1.0, Jan 2024; small, stable, ESM-only | Pure JS, a few KB, returns `[pitch, clarity]` per frame. Clarity works as a voicing gate. No smoothing/octave correction: you add median filter + jump repair. **Best fit.** |
| [pitchfinder](https://github.com/peterkhayes/pitchfinder) | YIN, AMDF, McLeod, dynamic wavelet | **GPL-3.0** ([npm](https://registry.npmjs.org/pitchfinder)) | v2.3.4, Dec 2025 | Good algorithms (YIN is ideal for speech) but GPL would force the whole app GPL. Use as reference only, or write YIN yourself (~100 lines). |
| [aubiojs](https://github.com/qiuxiang/aubiojs) | aubio YIN/YINFFT via WASM | Wrapper says MIT, but [aubio itself is GPL-3](https://github.com/aubio/node-aubio) | npm 0.2.1, Nov 2022 (stale) | GPL contamination + WASM load; no advantage over pitchy for offline analysis of short clips. |
| [essentia.js](https://github.com/MTG/essentia.js) | PitchYin, [PitchYinProbabilistic (pYIN)](https://essentia.upf.edu/reference/std_PitchYinProbabilistic.html), Melodia | **AGPL-3.0** | npm 0.1.3 last published **Jun 2021** | pYIN + HMM voicing is the "right" speech algorithm, but AGPL, ~2-3 MB WASM, and effectively unmaintained on npm. Port pYIN ideas instead. |
| CREPE ([marl/crepe](https://github.com/marl/crepe)) / ml5 pitchDetection | CNN on raw waveform (tiny...full) | MIT | ml5 bundles a CREPE model; TF.js required | Very robust to noise, but trained on music/synthetic data; needs TF.js (~1 MB+) plus model, and is slower on phones. Overkill for clean close-mic speech. |
| [SPICE](https://blog.tensorflow.org/2020/06/estimating-pitch-with-spice-and-tensorflow-hub.html) | Self-supervised CNN (TF Hub / TF.js) | Apache-2.0 | Google, not updated since ~2020 | 16 kHz mono input; robust to background noise; same TF.js overhead. Fallback if noisy-room tracking proves bad. |

**Speech-specific requirements you must add regardless of library:** analyse the *whole decoded recording offline* (not real-time) with ~40 ms window / 10 ms hop, F0 range ~60-500 Hz, voicing gate (clarity > ~0.8 and RMS threshold), octave-jump repair (halve/double outliers vs. running median), 5-point median smoothing, gap interpolation inside syllables only. All of this is a few hundred lines of TS and runs in milliseconds on any phone.

## 2. Mandarin tone classification

**ML classifiers on GitHub** (all research/student code, none ship browser-ready weights):
- [alicex2020/Mandarin-Tone-Classification](https://github.com/alicex2020/Mandarin-Tone-Classification): CNN on MFCC/mel/pitch contours, 99.8% test accuracy on Tone Perfect. No license, 3 commits. The accuracy is inflated by isolated, clean, native monosyllables from 6 speakers.
- [skabilesh07/Tone-classification](https://github.com/skabilesh07/Tone-classification): mel-spectrogram CNN on Tone Perfect, "100% clean accuracy". Same caveat.
- [tjysdsg/tone_classifier](https://github.com/tjysdsg/tone_classifier): more serious. Trained on AISHELL-3 + forced alignments (continuous speech), with an end-to-end recognizer. No pretrained weights found, license not stated.
- [claw89/Tone-Recognition](https://github.com/claw89/Tone-Recognition): notebooks (CNN, RNN).
- Papers: ToneNet (CNN on mel spectrogram, ~99% on a native syllable corpus, no official weights found); [end-to-end tone classification with context](https://ar5iv.labs.arxiv.org/html/2104.05657); wav2vec2 CTC on tonal syllables ([arXiv 2108.01122](https://arxiv.org/abs/2108.01122v2), ~50% tone error reduction); phonological-feature wav2vec2 MDD for L2 Mandarin ([arXiv 2606.22022](https://arxiv.org/abs/2606.22022), Interspeech 2026, no released model found).

What carries over: input = F0 in semitones normalized per speaker, resampled to a fixed length (e.g. 20-30 points) + energy + duration; a 1D-CNN/GRU of <50k parameters is enough. That exports trivially to ONNX (tens of KB). **All published accuracies are on native speech.** Expect much lower agreement on learner speech, and Taiwan T3 (low/low-falling, rarely dipping) differs from the Beijing-style "dipping" templates most projects use.

**Rule-based (the proven approach):** [SpeakGoodChinese 3](https://github.com/robvanson/sgc3) (GPL-3.0, JavaScript PWA, updated Feb 2026) does it this way in [`toneprot.js`](https://raw.githubusercontent.com/robvanson/sgc3/master/toneprot.js):
1. Extract a pitch tier at 10 ms.
2. Generate synthetic contours per tone from rules (`toneRules()`: T1 flat, T2 rising, T3 dipping with a floor, T4 full-range fall, neutral tone depends on the previous tone), scaled to the speaker's register and range.
3. Use DTW (`dtwTones()`) to compare the recording against every candidate tone sequence (`freeToneRecognition()`).
4. Accept if the target is closest within a level-dependent distance threshold.

This design fits our app directly. Re-implement it (GPL code can't be copied into a non-GPL app) with Taiwan T3 = low-falling. [Shinytone](https://chenzixu.rbind.io/files/shinytone_poster.pdf) (R) is worth reading for F0 artefact screening, speaker normalization and Chao 5-level mapping.

## 3. Existing tone-training apps to learn from

- **SpeakGoodChinese 3** ([web app](https://robvanson.github.io/sgc3/), [site](https://www.fon.hum.uva.nl/sgc)): record, draw the contour over a model contour, auto-judge the tone, and adjust strictness by level. Its README notes **Safari recording issues**, so test MediaRecorder `audio/mp4` decoding on iOS carefully. Reusable: algorithm design, word lists, UX of strictness levels. License: GPL-3.0.
- [PraatToneDrills](https://github.com/tcbrouwer/PraatToneDrills): Praat scripts for drills, useful for UI/drill ideas.
- ToneDetector (iOS, closed source): overlays user vs. sample contours for 1,259 tonal syllables. This is the UX benchmark.
- Tone Perfect's [related projects list](https://tone.lib.msu.edu/related) links more student classifiers.

Lessons: show **both contours on a normalized semitone axis** (not Hz). Time-align them (DTW or just stretch to the syllable count). Give per-syllable verdicts rather than a single score. Make strictness adjustable. Always let the learner replay both recordings.

## 4. In-browser speech recognition / pronunciation scoring

| Option | Size | Output | Verdict |
|---|---|---|---|
| Whisper tiny/base via transformers.js | ~40-200 MB | Characters | Untuned CER on AISHELL is about [32% (tiny) / 22% (base)](https://arxiv.org/abs/2509.23833). Its language model "corrects" mispronunciations and it gives **no tone info**. Not useful for scoring. |
| [Breeze-ASR-25](https://huggingface.co/MediaTek-Research/Twister) (MediaTek, Taiwan Mandarin) | 1.5B params; 1.0 GB Q4 to 2.9 GB | Characters | Apache-2.0 and excellent for zh-TW, but far too large for phones. Server-only, which doesn't fit $0. |
| [vosk-browser](https://www.npmjs.com/package/vosk-browser) + [vosk-model-small-cn](https://alphacephei.com/vosk/models) | 42 MB | Characters | Apache-2.0, but last release **Dec 2022**. Mainland-trained, no tones. Skip. |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) WASM (Apache-2.0, very active) | Streaming zipformer zh 14M; **KWS zipformer WenetSpeech 3.3M (~18 MB dir)** | Characters (ASR); **tonal pinyin tokens (KWS)** | The [KWS model uses `ppinyin` tokens with tone marks](https://k2-fsa.github.io/sherpa/onnx/kws/pretrained_models/index.html), e.g. `x iǎo ài t óng x ué @小爱同学`. You can register the target word plus tone/initial distractor variants and see which one fires, giving rough syllable/tone verification on-device. Mainland-trained (WenetSpeech), and the model license isn't stated, so check before shipping. **Best optional add-on.** |
| HF wav2vec2 "pinyin" models ([AngelOnFira/…-common-voice-pinyin](https://huggingface.co/AngelOnFira/wav2vec2-base-common-voice-pinyin), [snu-nia-12/…phone-pinyin_chinese](https://huggingface.co/snu-nia-12/wav2vec2-large-xlsr-53_nia12_phone-pinyin_chinese)) | 95M-300M params | Pinyin (tone format undocumented) | The first reports WER 1.0 (it doesn't work). The second has no model card. **Not usable.** |
| Kaldi GOP for Mandarin | n/a | Phone-level scores | Exists only in papers ([2009.02573](https://arxiv.org/pdf/2009.02573), [2005.08440](https://arxiv.org/pdf/2005.08440)). No maintained open recipe with learner models. Skip. |

Realistic per-syllable **initial/final** correctness on a phone in 2026 is not available off the shelf. Tone correctness is best handled by the F0 pipeline.

## 5. Datasets for testing / calibration

- **Common Voice zh-TW**: **CC0**, ~131 h / 2,291 speakers (77 h validated), Taiwan accent ([Mozilla Data Collective](https://datacollective.mozillafoundation.org/datasets/cmn2g7eaj01fio10769r1m96n)). Sentences only, so derive tone labels via a pinyin dictionary (pypinyin/MOE dictionary) + forced alignment. **Best Taiwan-accent source.**
- **AISHELL-1** ([SLR33](https://openslr.org/33), Apache-2.0, 170 h, 400 speakers) and **AISHELL-3** ([SLR93](https://openslr.org/93/), Apache-2.0, 85 h, 218 speakers, ships tonal pinyin per character). Mainland accent; good for training a small F0 tone model.
- **Tone Perfect** (MSU): 6 native speakers × 410 syllables × 4 tones (~9,840 files). Available **by request form**, and [no public license terms](https://tone.lib.msu.edu/cite). Use it internally for testing only and don't redistribute or bundle it.
- **LATIC** ([IEEE DataPort](https://ieee-dataport.org/open-access/latic-non-native-pre-labelled-mandarin-chinese-validation-corpus-automatic-speech)): 4 h of learner Mandarin (4 speakers, annotated), open access. The only easy learner-speech source; tiny.
- **[Griffith L2 errors dataset](https://researchdata.edu.au/audio-recordings-l2-errors-dataset/1465210)**: Australian-English learners, segmental + tonal errors. Check its license.
- **MATBN** (Taiwan broadcast news): distributed by ACLCLP for a fee, not permissive.
- **Your own Microsoft zh-TW TTS clips** (several voices) are an immediate Taiwan-accent sanity check for the classifier. Check Azure terms before using TTS output as ML *training* data.

## iOS Safari / Android constraints

- **WebGPU**: on by default only from [Safari 26 / iOS 26](https://appdevelopermagazine.com/webgpu-in-ios-26/). Older iPhones lack it, so always keep a WASM path. None of the recommended MVP pieces need it.
- **SharedArrayBuffer / WASM threads** (multi-threaded onnxruntime-web, some sherpa-onnx builds) require `crossOriginIsolated`, i.e. COOP `same-origin` + COEP `require-corp` in Cloudflare Pages `_headers`. Safari supports this, but every cross-origin resource (CDN scripts, fonts, audio) then needs CORP/CORS headers. Prefer self-hosting everything or single-threaded WASM.
- **WASM SIMD** is fine on Safari ≥16.4.
- **Memory/download**: iOS tabs die around 1-1.5 GB, so keep models under ~50 MB and cache them in Cache Storage. Non-installed sites can have storage evicted; home-screen PWAs fare better.
- **Recording**: Safari's MediaRecorder emits `audio/mp4` (AAC). Decode with `AudioContext.decodeAudioData`, then resample to 16 kHz yourself.

## Recommendation (prioritized)

**(a) Pitch extraction: pitchy (MPM, 0BSD/MIT)**, run offline on the decoded clip in a Web Worker. Add your own voicing gate, octave repair, median smoothing and semitone conversion (`12·log2(f/ref)`, ref = speaker median or a rolling per-user baseline). Pre-compute model-audio contours at build time (Node script, same code) and ship them as JSON. *Effort: 2-4 days.* Upgrade path if noisy rooms break it: a pYIN-style HMM voicing pass, or CREPE-tiny/SPICE via TF.js (~+2 days, +1-5 MB).

**(b) Tone classification**
- **MVP (rule/template-based, SGC3-style, clean-room re-implementation).** Segment syllables using the known syllable count (voiced runs + energy dips, fallback: equal split of the voiced region). Per syllable, compute normalized semitone features (onset, offset, min, min position, slope, range). Classify with Taiwan-specific templates: T1 high-level, T2 rising, **T3 low/low-falling**, T4 high-falling, neutral = short/relative. Also report DTW distance to the model voice's contour. Tune strictness levels against MS TTS voices + a few native Taiwanese speakers. *Effort: 1-2 weeks including tuning.*
- **Later.** Train a tiny 1D-CNN/GRU on normalized F0+energy per syllable from Common Voice zh-TW (Taiwan accent, CC0) + AISHELL-3 (Apache-2.0), validated on LATIC/your users' opt-in recordings. Export to ONNX (<100 KB) and run with onnxruntime-web single-threaded WASM, or hand-code the forward pass in TS. Keep the rule engine as an explainable fallback. *Effort: 2-4 weeks.*

**(c) Optional word/syllable recognition: sherpa-onnx WASM keyword spotting** (3.3M-param zh KWS, tonal-pinyin tokens, ~18 MB, Apache-2.0 code). Use it as a "did they say the right syllables (and roughly the right tones)" check by scoring the target against distractor variants. Mainland-trained, model license unverified, and accuracy on learners unknown, so position it as a hint, not a grade. *Effort: 1-2 weeks incl. WASM integration and iOS testing.* Avoid Whisper/Vosk/Breeze for scoring; they output characters, hide tone errors, and Breeze is too large.

**Licensing guardrails:** don't import pitchfinder, aubio(js), essentia.js or SGC3 code unless the app goes GPL/AGPL. Learn from them, implement independently.
