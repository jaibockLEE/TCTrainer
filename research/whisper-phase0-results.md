# Whisper / on-device ASR Phase 0 spike: measured results (2026-11-08)

Throwaway spike, run on the owner's Windows desktop. Work lives in the git-ignored `.work/whisper-spike/` (scripts, clips, raw per-clip JSON, a phone test page). Nothing in `app/`, `worker/`, `shared/`, CI or any package.json was changed. Follows `research/whisper-options.md` section 8 and `research/whisper-addendum.md` E.2.

Legend: **[M]** measured here. **[N]** not measured. **[E]** estimate.

## 1. Setup [M]

- Machine: Windows 10, Intel i7-11370H (4 cores / 8 threads), 32 GB RAM, RTX 3050 Ti (not used). Chrome (headless) with a fresh profile per run.
- Whisper runs: transformers.js 4.3.2 (from jsDelivr) in headless Chrome, ONNX Runtime Web **WASM CPU, 1 thread** (page not cross-origin isolated, so no wasm threads; this matches what a phone PWA would get). Models from `onnx-community/whisper-{tiny,base,small}`, `dtype` int8 for encoder and merged decoder, `language: zh`, `task: transcribe`, no prompt.
- SenseVoice-Small int8: sherpa-onnx 2.0.1 npm package (its **WASM build, run under Node 24, 1 thread**), model `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17` from the k2-fsa GitHub release. This is WASM but **not in a browser**; browser latency and memory were not measured.
- Taiwan fine-tune: `jun-han/whisper-small-zh-TW` (Apache-2.0 on the model card; base openai/whisper-small; trained on Common Voice 16.1 zh-TW; the card reports CER 15.6% on its own eval set). It only ships PyTorch weights, so I **converted it myself** (optimum ONNX export, then dynamic int8 quantisation, decoders merged) and ran it in the same Chrome harness from a local server. The conversion needed a monkey-patch of optimum for Python 3.14. The result is larger than the onnx-community small (see table).
- Test set (60 clips, 251 s): 35 **sentences** cut from the publisher's native-speaker lesson recordings (`app/public/lessons/audio/*-text.mp3` at the line start/end times in the lesson JSON; books 1-5) and 25 **words** from `app/public/audio/*.mp3`.
  **Important caveat: the word clips are NOT native speakers. They are the app's Edge neural TTS (zh-TW-HsiaoChen) clips, ~1.9 s each, padded with silence.** There was no per-word native audio on disk without segmenting the publisher vocabulary tracks, which I did not do. 6 of the 25 "words" are single syllables (particles and measure words such as 嗎, 了, 件, 罵), which are very hard to recognise in isolation.
- Robustness set: 15 of these clips (5 words, 10 sentences) degraded with pink noise (amplitude 0.02) after cutting volume to 25%.
- Scoring: CER = character edit distance after folding both reference and output to Simplified with opencc-js (so Traditional/Simplified output does not count as an error), punctuation removed. Pinyin match: both sides converted to toneless pinyin with pinyin-pro (reference pinyin derived from the target hanzi, because the book pinyin is word-spaced), then Taiwan mergers applied (zh=z, ch=c, sh=s, n/l/r merged, -eng=-en, -ing=-in); reported as syllable error rate (SER).
  Both are rough. The CER on 25 words is only ~38 characters, so word figures are very noisy.

## 2. Results [M]

Latency is wall time of the whole `asr()` call in the page (feature extraction + encoder + decoding) for one clip, on this desktop. "First" is the first clip after load. Medians are over the 60 clean clips.

| Model | Download (actual) | Load time | First clip | Median / clip | p90 | Peak memory | Words CER (25) | Sentences CER (35) | Sentences with CER <= 15% | Output script |
|---|---|---|---|---|---|---|---|---|---|---|
| Whisper tiny int8 | 45.1 MB (incl. 5.5 MB ORT wasm) | 3.6 s | 2.0 s | **1.9 s** | 2.2 s | 1.0 GB* | 43.8% | **14.2%** | 18/35 | mixed: 20 T / 20 S / 5 mixed / 15 neutral |
| Whisper base int8 | 79.5 MB | 5.0 s | 3.7 s | **3.7 s** | 4.0 s | 1.1 GB* | 56.3% | 8.9% | 28/35 | mixed |
| Whisper small int8 | 243.8 MB | 10.1 s | 10.9 s | **11.0 s** | 12.2 s | 1.7 GB* | 16.7% | 5.3% | 32/35 | mixed: 24 T / 20 S |
| Whisper small zh-TW fine-tune (my int8 conversion) | 92.2 + 194.8 = **287 MB** (+ ~5.5 MB ORT wasm) | 4.0 s (from local disk, not network) | 10.9 s | **11.2 s** | 11.8 s | 1.7 GB* | 27.1% | **4.7%** | 34/35 | **Traditional** (47 T / 2 mixed / 11 neutral, 0 S) |
| SenseVoice-Small int8 (sherpa-onnx WASM in Node) | 228.5 MB (239.2 MB model + 0.3 MB tokens) | 1.1 s | 0.4 s | **0.5 s** (words 0.34 s, sentences 0.90 s) | 1.2 s | 0.4 GB (Node RSS) | **6.3%** | 5.1% | 33/35 | **Simplified always** (48 S, 0 T) |

\* Sum of working sets of all Chrome processes of the run (browser + renderer + GPU + utility), sampled every 3 s with `wmic`. This overcounts shared pages and includes the browser itself, so treat it as an upper bound. The JS heap alone was not informative because the model lives in WASM memory.

Real-time factor (median latency / audio length), words / sentences: tiny 0.95 / 0.34; base 1.89 / 0.64; small 5.7 / 2.0; zh-TW small 5.8 / 2.0; SenseVoice 0.18 / 0.15.

Pinyin-level (toneless, Taiwan mergers) syllable error rate, words / sentences: tiny 31.3% / 7.3%; base 43.8% / 3.3%; small 6.3% / 3.0%; zh-TW small 12.5% / 1.6%; SenseVoice 6.3% / 4.5%. Exact-hanzi sentences (after folding): tiny 9/35, base 15/35, small 19/35, zh-TW 20/35, SenseVoice 17/35. A hanzi miss that is still a pinyin match ("homophone substitution") happened on 5 / 10 / 8 / 9 / 7 of the 35 sentences respectively.

Words split by length (CER): multi-syllable words (19): tiny 33.3%, base 52.4%, small 7.1%, zh-TW 11.9%, SenseVoice **0.0%**. Single-syllable words (6): tiny 117%, base 83%, small 83%, zh-TW 133%, SenseVoice 50%. So most word errors are isolated particles and (for base/tiny) hallucinations, not ordinary vocabulary.

Worst misses (heard text), typical: 嗎 -> 妈 / 媽媽 / "ma" / 慢; 認識 -> 院士 / 任世 / 原始; 件 -> 剑 / 千 / 見; 了 -> 老 / 啦 / "《大神》" (base) / 我愛你 (zh-TW); 林 -> "0" (small, SenseVoice); 游泳 -> 有勇 / 有有 / 佢哋 (base); 得到 -> "字幕製作人 李宗晨" (base). Worst sentences were 5-22% CER, mostly proper names (麗莎 -> 栗沙 / 丽莎) or near-homophones (學期 -> 学习). Full per-clip output is in `.work/whisper-spike/scored.json`.

Key behaviours [M]:
- **Whisper latency does not depend on clip length** (1.9 s words and sentences up to 8 s cost the same) because the encoder always works on a 30 s padded window. SenseVoice scales with length and is about 20x faster than Whisper small here.
- **Whisper base/tiny hallucinate on short, padded clips** (examples above; 2 of base's 25 word clips were empty). This is the usual Whisper failure on clips with little speech.
- Whisper output script is unpredictable without a prompt (tiny/base/small mix Traditional and Simplified; the zh-TW fine-tune is consistently Traditional). SenseVoice is always Simplified, so folding is mandatory.
- SenseVoice applies inverse text normalisation and punctuation (e.g. a name 林 came out as "0"; "Gloria" kept as Latin letters).

## 3. Robustness probe (noise + low volume), 15 clips [M]

CER on the same 15 clips, clean vs degraded:

| Model | Clean | Degraded |
|---|---|---|
| tiny | 13.7% | **229.5%** (runaway repetition: a 機車 clip became "记得点赞" repeated ~10 times; a loop guard would be mandatory) |
| base | 7.9% | 7.2% |
| small | 5.0% | 5.8% |
| zh-TW small | 5.8% | 5.0% |
| SenseVoice | 4.3% | 5.8% |

Mild noise at 25% volume barely hurt anything except tiny. This is a very gentle degradation; phone microphones with room noise and non-native speech are not covered.

## 4. What the "auto-correct" probe could and could not show

- **Wrong-tone / learner speech: NOT TESTED.** There are no learner recordings and I did not synthesise wrong-tone audio, so I cannot say whether any model forgives a wrong tone. Do not read the CER above as a false-pass rate.
- What I could observe from native audio: the models sometimes return a **different hanzi string with the same toneless pinyin** (small: 塞車 -> 賽車 and ...看到麗莎 -> ...栗沙; SenseVoice: 家文 -> 佳文/嘉文; several models: 嗎 -> 妈 and 罵 -> 妈 for the isolated syllable). That shows the output is driven by a language-model prior and is not a faithful phonetic transcript, so scoring a learner on hanzi match could reject right speech (homophone swaps) and could also accept wrong speech that the model "fixes". Matching at toneless-pinyin level is less brittle (SER is lower than CER for every Whisper model) but also more forgiving, and neither says anything about tones. This is observation only, not a measured false-pass rate.

## 5. Go / no-go against the E.2 thresholds

Thresholds: median latency <= 3 s on the oldest target phone; CER on correct native lines <= 15% after folding; no memory kill in 10 runs.

**Phone latency and memory-kill behaviour were NOT measured (no iPhone available to me). Only desktop numbers exist. Phone figures are estimates: expect WASM on an older iPhone to be roughly 2-5x slower than this desktop [E], and a 1.7 GB working set is a likely kill on 3-4 GB phones [E].**

| Model | Desktop latency vs 3 s | Native-line CER <= 15% | Verdict |
|---|---|---|---|
| Whisper tiny | 1.9 s: passes on desktop, but a phone would likely fail [E] | Sentences 14.2% (only just; 17 of 35 lines are above 15%), words 44%; runaway loops under noise | **No.** Too inaccurate and it loops. |
| Whisper base | 3.7 s: fails on desktop already | Sentences 8.9% pass; words 56% (hallucinations on short clips) | **Marginal-to-no.** Fine on sentences, unreliable on single words, too slow on phones [E]. |
| Whisper small (int8) | 11 s: fails by ~4x on desktop; phones worse or out of memory [E] | Sentences 5.3%, words 16.7% | **No for on-device in the browser**, even though accuracy is good. |
| Whisper small zh-TW (my conversion) | 11 s: same failure; 287 MB as converted is over the 250 MB budget (better quantisation might reach ~250 MB [E]) | Sentences **4.7%** (best), words 27% (noisy, driven by particles); reliably Traditional | **No for phones** (latency); the most accurate on sentences with the cleanest output. Only worth keeping for a server/desktop route. Licence looks fine (card says Apache-2.0, CC0-based training data, MIT base) but I checked only the card text. |
| SenseVoice-Small int8 | 0.5 s on desktop Node WASM: passes with ~6x margin, so it could plausibly hold 3 s on an old phone [E] | Sentences 5.1%, words 6.3% (multi-syllable words 0%) | **Promising.** Caveats: not yet run in a browser or on a phone; ~0.4 GB RSS in Node; always Simplified; the model-weights licence is FunASR's custom "model-license" (HF card says "other"; the sherpa copy only points to FunASR) and **must be read by the owner before shipping**. |

Overall: on this test set, speed ranks SenseVoice >> Whisper tiny > base >> small, and for native-line accuracy SenseVoice and the two small-class Whisper models are on par (CER ~5%). Only SenseVoice combines accuracy and latency compatible with the thresholds. The next experiment that matters is SenseVoice in the browser on a phone.

## 6. What I could not measure or do

- Any phone number (latency, memory kill, WebKit behaviour, home-screen storage): **[N]**.
- SenseVoice inside a browser (sherpa-onnx web WASM build): only the Node WASM build was run **[N]**.
- whisper.cpp WASM (tiny/base/small q5_1): not run (time).
- WebGPU: not tried on purpose; WASM CPU 1 thread is the case that matters for iOS < 26.
- Learner / wrong-tone / non-native speech and any false-pass rate: no data **[N]**.
- Multi-threaded WASM: not tested (needs COOP/COEP headers).
- Native-speaker isolated words: only TTS words were used; the word numbers describe synthetic speech. Word CER is noisy (25 words, 6 are single particles).
- The test set is 60 clips from one publisher voice set; differences of a point or two are not significant.

## 7. What the owner needs to do on a phone

A static page is ready at `.work/whisper-spike/phone/` (not committed, not deployed): `index.html`, `clips.json` and 10 WAV clips (4 TTS words, 6 native sentences, 1.6 MB total). It loads transformers.js from jsDelivr and the model from Hugging Face, runs the 10 clips with Whisper tiny/base/small (selector), and prints one copyable JSON with per-clip latency, load time, storage estimate, whether `crossOriginIsolated`/WebGPU exist, and the heard text. It does **not** include SenseVoice (needs the sherpa-onnx web build; next step if wanted) or the zh-TW fine-tune. It was not test-run on a phone, and I did not run the page itself in a browser (the same code path is in `run.html`, which was).

1. Host the folder over HTTPS for free: either push the `phone/` folder to a new, separate throwaway GitHub repo and enable GitHub Pages (Settings, Pages, branch main), or drag-and-drop the folder into a new Cloudflare Pages project (Direct Upload). All files are far below the 25 MiB / 100 MB limits. I did not create accounts or tokens or deploy anything. (Plain http on a LAN IP also runs the models, but the Copy button and some storage APIs need HTTPS; select-all in the text box is the fallback.)
2. On the oldest and newest iPhone: open the URL in Safari, choose **base**, tap Run, wait for DONE (keep the screen awake; the first run downloads ~80 MB), tap Copy JSON and send me the result. Repeat with **tiny** and **small** if time allows. If Safari reloads the page or the tab dies mid-run, that is the memory-kill result; note which model and which clip number.
3. Optional: add to Home Screen and repeat once, to see whether the installed PWA behaves differently.

## 8. Reproduce

All in `.work/whisper-spike/` (git-ignored): `build.mjs` (test set), `run.mjs` + `run.html` (Chrome/transformers.js harness; args: name, repo, dtype JSON, output file), `sv.mjs` (SenseVoice), `score.mjs` (CER/pinyin), raw outputs `results_*.json` and `scored.json`, `export.sh` + `quant.py` + `q2.py` (zh-TW ONNX conversion), `phone/` (test page).
