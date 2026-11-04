# Whisper and other speech models for TCTrainer: options, plans, questions (research, 2026-11-05)

Scope: could OpenAI Whisper (or similar open/hosted speech models) improve speech recognition and pronunciation feedback in TCTrainer? Constraints from the owner: free nonprofit app, handful of invited learners, mostly iPhone home-screen PWAs plus desktop browsers, Cloudflare Workers free plan + D1, **we do not host Whisper models ourselves on Cloudflare**; an opt-in on-device download from a third-party CDN (e.g. Hugging Face) is acceptable.

Builds on `research/pronunciation-and-tones.md` (Oct 2026), which concluded: F0 pitch/tone analysis is the right tone engine; Whisper/Vosk are poor at scoring. This document re-checks that for Whisper specifically and lays out the options.

Verification status: facts below were checked against web sources on 2026-11-05 unless marked **[unverified]** or **[from memory]**. Nothing here was run on a real iPhone. No code was changed.

---

## 0. TL;DR

1. **ASR (Whisper or otherwise) tells us "which characters did the learner say". It cannot tell us "was the tone right".** Whisper's language model deliberately repairs mispronunciations (it will often output the intended word for a tone-wrong utterance), so it is a *weaker* pronunciation signal than the app's existing F0 analysis. Its value is a better, more consistent "did you say the right words" check than the browser's Web Speech API, especially on iPhone.
2. **Best on-device candidate is not necessarily Whisper**: for Mandarin, SenseVoice-Small (~230 MB int8) and Paraformer (~230 MB int8) beat Whisper-large-v3 on Chinese CER in published benchmarks, but they are mainland-trained and too big for a casual phone download. Whisper tiny/base (40-80 MB quantized) are small enough but weak on Mandarin (tiny CER ~32%, base ~22% on AISHELL untuned, see earlier note). **Whisper small (~250 MB quantized) is the first size that is plausibly good enough for Mandarin, and it is too big for the 40-150 MB budget in the brief.** So on-device Whisper is a real accuracy/size squeeze. Honest bottom line: only base (maybe small) is realistic on iPhones, and base's accuracy on learner Mandarin will be marginal.
3. **Cheapest, quickest, best-accuracy path is a hosted API behind our Worker** (Groq whisper-large-v3-turbo ~$0.04/hour with a free tier; OpenAI gpt-4o-mini-transcribe $0.003/min; Cloudflare Workers AI whisper-large-v3-turbo $0.0005/min with 10,000 free neurons/day). It costs almost nothing at our scale, but sends learner audio to a third party and needs the network. Workers AI conflicts with the "we don't host models on Cloudflare" preference (clearly labelled below, not a recommendation).
4. **Recommendation: phased.** Phase 0 two-day spike measuring accuracy on our own audio with Whisper-via-API (no app change) and whisper-base in a throwaway page. Phase 1 opt-in "Better word check" beta behind a Settings switch: hybrid, on-device base/small via transformers.js where WebGPU/memory allows, Worker-proxied hosted API otherwise (or instead). Keep F0 tone analysis as the tone engine, unchanged. Decide the default after the beta data. Details in section 8.

---

## 1. What the app does today and its limits

### Current speech stack (from code)
- **Recording**: `app/src/lib/voice.ts` `Recorder` (MediaRecorder on the shared stream from `lib/mic.ts`, loudness-based VAD: `END_SILENCE_MS=1000`, `NO_SPEECH_MS=5000`, `MAX_RECORDING_MS=15000`). `lib/audioSession.ts` handles the iOS audio-session conflict between playback and recording.
- **Tones**: `app/src/lib/tones/*` (`pitch.ts` F0, `segment.ts` syllable segmentation, `classify.ts`, `analyze.ts`) plus `components/ToneChart.tsx`. On-device, instant, offline, works on every phone.
- **Words**: browser **Web Speech API** (`SpeechRecognition`/`webkitSpeechRecognition`), `lang='zh-TW'`, `continuous`, `interimResults`, several alternatives. Optional Chrome-only extras: `processLocally` and contextual-biasing `phrases` after `probeOnDeviceRecognition()` (`voice.ts` ~L374). Gated by a Settings switch and `lib/wordCheck.ts` (unsupported / off / denied views, DENIED_ERRORS).
- **Scoring**: `lib/speechMatch.ts` character-level tolerant alignment (Simplified->Traditional folding, homophone "sound-alike" credit via `data/charSounds.json`, pass rule: 1-2 chars all, 3+ chars ceil(0.7 x len)).
- **UI**: `components/exercises/Speak.tsx`, `SpeakSentence.tsx`, `components/lesson/steps/SpeakLine.tsx`, `SpeechResult.tsx`, `WordCheckNotice.tsx`.
- **Caching**: `vite.config.ts` precaches only `**/*.{js,css,html,png,svg}`, `*.json`, `audio/*.json`, `lessons/index.json` (max 5 MB per file). Book audio, stroke data, and lesson JSON (~30 MB in `public/lessons`) are fetched on demand into book caches (`sw.ts` `isBookFile`). `public/_headers` sets only no-cache for `sw.js`/`registerSW.js` and a manifest content-type. No COOP/COEP headers, so `crossOriginIsolated` is false (matters for multi-threaded WASM, see 3.4).
- **Dependencies**: deliberately light (React, Dexie, hanzi-writer, ts-fsrs). CLAUDE.md says do not add heavy dependencies to root or `app/package.json`.

### Current limitations (honest list)
1. **Web Speech on iPhone is Apple's server-or-device recogniser behind a prefix, flaky in installed PWAs.** Reports say recognition may not work at all in an installed home-screen PWA, and there is a known audio-session bug where mic recognition locks up after media playback (workaround: route playback through Web Audio). The app already works around some of this (`audioSession.ts`) but we cannot test on a real iPhone from headless Chrome. **[Reports found by web search; not independently reproduced.]**
2. **Not available in some browsers** (Firefox has no SpeechRecognition). Android Chrome uses Google's server; **`processLocally` / on-device packs exist only on desktop Chrome 139+, not Android Chrome** (checked via caniuse/MDN/chromium threads). So privacy-preserving offline recognition is effectively desktop-Chrome-only.
3. **Audio leaves the device** (Chrome -> Google, Safari -> Apple) with the current default. The app already tells users this (`enableNote`).
4. **No control over output script or model behaviour**: the engine decides Simplified vs Traditional (the app folds variants in `speechMatch.ts`), and picks homophones. Accuracy for *learner* Mandarin is whatever the vendor tuned for native speakers.
5. **Engine "autocorrects" learners.** Strong language models (all modern ASR) tend to output the intended sentence from mispronounced speech; it passes people who are wrong and sometimes fails people who are right because of a rare-word choice.
6. **No timestamps / confidences usable per syllable.** Web Speech gives a confidence per alternative, nothing about syllable boundaries. Syllable segmentation for tones comes from the app's own energy/voicing heuristics (`tones/segment.ts`), which can mis-split in noise or fast speech.
7. **Tone judgement is F0 templates only.** It handles clean close-mic speech, but is vulnerable to octave errors, whispering, noisy rooms, creaky voice and tone sandhi (3-3, yi/bu, neutral tone), and it is not validated against Taiwan learners (rule templates were taken from Beijing-style sources with Taiwan T3 adjustment). No ML tone model yet.
8. **Initials/finals (zh/ch/sh vs z/c/s, retroflex, -n/-ng) are not assessed at all**, and in Taiwan Mandarin these are *legitimately merged by native speakers*, so the "correct" target is a policy question for the owner.
9. **VAD is RMS-threshold based**: background TV/noise can fail to end the recording or never trigger.
10. **Nothing is testable end-to-end in CI against a real recogniser**; e2e can only inject fakes. Real-device microphone checks are on the owner (CLAUDE.md).

---

## 2. Facts about Whisper and the alternatives (current as of 2026-11-05)

### 2.1 Whisper itself
- OpenAI Whisper code and weights are MIT-licensed (per the upstream repo; **[from memory, standard knowledge]**). Fine-tunes carry their own licences (see Breeze below, Apache-2.0).
- Sizes (ONNX export on Hugging Face `onnx-community/*`, file sizes read 2026-11-05; the app would download encoder + merged decoder, so figures are sums, approximate):

| Model | Quantization | Encoder | Decoder (merged, approx) | Total download | Notes |
|---|---|---|---|---|---|
| whisper-tiny (39M) | int8/q8 | 10.1 MB | ~30 MB | **~40 MB** | q4 variants of the decoder are larger (86 MB) in this repo, so use int8, not q4 |
| whisper-base (74M) | int8/q8 | 23.2 MB | ~53 MB | **~75-80 MB** | q4 encoder 18.8 MB but q4 decoder 123 MB; use int8 |
| whisper-small (244M) | int8/q8 | 92.3 MB | 156 MB | **~250 MB** | too big for the brief's budget |
| whisper-large-v3-turbo (809M) | q4f16 | 370 MB | ~194 MB | **~565 MB** | best accuracy, not viable on iPhones |

  (Decoder "with past" variants add extra files, so the transformers.js merged decoder is the one to count. Exact file lists differ per repo and per transformers.js version; the sums above are an estimate to +/-20%.) whisper.cpp quantized sizes found: tiny.en Q5_1 ~31 MB, base.en Q5_1 ~57 MB (English-only variants shown; multilingual ones are somewhat larger, **[unverified]**).
- **Accuracy for Mandarin** (from the Oct 2026 note and today's search): untuned CER on AISHELL about 32% (tiny) and 22% (base) (arXiv 2509.23833). Whisper-large-v3 12.55% CER vs SenseVoice-Small 10.78% on a zh benchmark (FunAudioLLM paper arXiv 2407.04051, mainland read speech). Small is in between; **I did not find a reliable small-model Mandarin number, so treat as unknown until our spike.**
- **Taiwan-specialised**: **Breeze-ASR-25** (MediaTek Research, Whisper-large-v2 fine-tune, Taiwan Mandarin + Mandarin/English code-switching, Apache-2.0, claims up to 56% lower WER than large-v2 on Taiwan data). Released as whisper.cpp GGML (Q5_0 ~1.08 GB), GGUF (Q4_K_M ~1.0 GB), CoreML (~1.05 GB), CTranslate2. **All ~1 GB: far too big for an on-device browser download; usable only on a server we do not want, or via some third party that hosts it [none verified].**
- **Distilled Whisper** (distil-whisper) is English-only; there is no widely used multilingual distilled variant that I could verify. **[unverified: check for newer community distills of small/base on Mandarin before the spike.]**

### 2.2 Traditional vs Simplified output and zh-TW steering
- Whisper has a single `zh` language token (plus `yue` for Cantonese). It was trained on a mix of Simplified and Traditional, so output script is unpredictable; a prompt can bias it. Common trick: pass an `initial_prompt`/`prompt` written in Traditional, e.g. `以下是臺灣國語的句子，使用繁體中文。` (OpenAI's own docs say prompts steer style/spelling; GitHub discussion openai/whisper #277 and others confirm it works "most of the time", not always).
- Practical consequence for us: **we never need Whisper to output the right script.** `speechMatch.ts` already folds Simplified to Traditional before comparing, so wrong script costs nothing. Using the *target line* as the prompt (biasing the decoder towards the expected text, like the Chrome `phrases` feature) improves recognition but **makes the "autocorrects to what you meant" problem worse**; we must choose consciously (see 2.5).
- `zh` vs `yue`: always force `language: 'zh'`. Don't leave language auto-detect on (short clips misdetect, and Cantonese or Japanese output happens).
- Hallucinations: Whisper invents text on silence/noise ("thank you for watching", subtitle credits) and repeats loops. We have our own VAD so only send voiced audio, trim silence, and reject output when compression ratio/log-prob are bad (transformers.js exposes less of this than openai-whisper; a hosted API returns `avg_logprob`/`no_speech_prob` in verbose mode on OpenAI/Groq whisper, **[from memory]**).

### 2.3 Whisper is not a tone scorer
- Whisper outputs characters. Tones are encoded in character choice. It uses full-sentence context to choose characters, so a wrong tone often produces the intended word anyway (false pass), or a different homophone-with-other-tone word (false fail with no explanation of *why*).
- Whisper's decoder also gives per-token probabilities; low probability on the target token **could** serve as a weak "something was off" signal. Unvalidated. Treat as a research item, not a feature.
- Alternatives that actually model tones: Azure Pronunciation Assessment (see 4.2), wav2vec2-style CTC-tonal-syllable models (research only, no released learner models found), sherpa-onnx KWS with tonal pinyin tokens (small, ~18 MB, mainland-trained, licence unchecked) as described in the previous note. **The right architecture is complementary: ASR for words, F0 pipeline for tones.**

### 2.4 Word and syllable timestamps / forced alignment
- Whisper `return_timestamps: 'word'` (transformers.js) works via cross-attention + DTW. Granularity is coarse (~20 ms frames, errors of 100-300 ms are common) and for Chinese it gives per-token (often per-character) times, because Whisper tokens are not syllables. Fine for "roughly where is each character", not accurate enough to cut a syllable for F0 analysis on its own. **[from memory + general reports; not tested by me.]**
- Better: **CTC forced alignment** against the *known* target text. Meta MMS-FA (wav2vec2, 300M params, ONNX int8 exports exist on HF, e.g. `Vivek2259/mms-fa-mm8`; Node `mms-forced-align` package) does Viterbi alignment using romanisation. Size is large (hundreds of MB even int8 **[unverified exact size]**), and Mandarin goes via romanised (uroman) text, not pinyin with tones. A small purpose-built Mandarin CTC aligner (e.g. sherpa-onnx's zipformer/ paraformer CTC models, ~20-40 MB) could align characters to audio. **No ready browser-sized Mandarin forced aligner was verified.**
- Cheaper alternative inside the app: we already know the number of syllables, so `tones/segment.ts` can be improved with ASR-provided character times as a *prior* (not a replacement).

### 2.5 Design decision: "check against the target" vs "free recognition"
Two modes, and the owner should choose (question Q6):
- **Constrained/biased** (prompt with the target; or compare Whisper's token log-probs of the target): higher pass rates, kinder, but passes mispronunciations.
- **Free recognition** (no prompt or generic prompt): honest, stricter, more false fails from rare words and homophones (already tolerated by `charSounds`).

---

## 3. On-device runtimes: what works on an iPhone PWA in 2026

### 3.1 transformers.js (Hugging Face) + ONNX Runtime Web
- Apache-2.0 library. v4 (Feb 2026 per one source; **[single secondary source, unverified]**) added/boosted a WebGPU backend; WASM remains the universal fallback. Package + onnxruntime-web WASM binaries are several MB of JS/WASM on top of the model (`onnxruntime-web` wasm ~10-25 MB depending on build **[from memory]**). Models are fetched from `huggingface.co` / `cdn.jsdelivr.net` at runtime, cached via Cache Storage by default (`env.useBrowserCache`).
- Whisper reference apps: `xenova/whisper-web`, WebGPU Whisper demos. Real-time factors vary hugely by device; **I found no trustworthy iPhone benchmark** in search. Rule of thumb from whisper.cpp WASM docs: tiny/base reach ~2-3x real time on a modern desktop CPU in WASM, and the authors recommend *against* mobile phones. Expect an older iPhone (e.g. 11/12) with WASM-only to take several seconds for a 5-second clip on base; newer iPhones with WebGPU much less. **Treat all iPhone latency as unknown until the spike.**
- Memory: encoder runs on a 30 s padded window regardless of clip length (Whisper pads to 30 s), so a 3-second clip costs the same encoder time as 30 s. That is the main reason latency is flat and not tiny. Mitigation: some runtimes/forks support shortened windows for short clips (whisper.cpp `audio_ctx`; **[transformers.js equivalent unverified]**).

### 3.2 WebGPU on iOS
- WebGPU shipped by default in Safari 26 / iOS 26 (reports say all major browsers shipped by default late 2025, ~83% global coverage). Older iOS (<26) has none, so the **WASM path is mandatory**. GPU memory limits on iPhones are tighter than desktop; large models (small+) may fail to allocate. **Whether installed home-screen PWAs get the same WebGPU limits as Safari tabs: not verified.**
- iOS kills pages that exceed memory (order of ~1-1.5 GB per earlier note; not re-verified). A fp32 whisper-small decoder (615 MB) would not survive; int8 small (~250 MB weights + runtime buffers) is borderline on 4 GB phones **[estimate]**.

### 3.3 whisper.cpp WASM
- Single-file-style WASM build; tiny/base/small supported, "beyond small memory and performance are unsatisfactory" (upstream README). Uses SIMD (Safari >=16.4 OK). Quantized GGML Q5 files reduce size ~2.5x. Multi-threaded WASM needs `SharedArrayBuffer` => cross-origin isolation (3.4). No WebGPU path. Less maintained as a web library than transformers.js. **Not preferred**: transformers.js gives the same models with WebGPU optionally.

### 3.4 Cross-origin isolation cost for us
Threaded WASM needs COOP `same-origin` + COEP `require-corp` on every page and CORP/CORS on every cross-origin subresource. Our app is same-origin for audio/fonts, but Hugging Face model downloads do send CORS headers; the Worker `run_worker_first: true` setup lets us add headers centrally in `worker/`. Risk: any embedded cross-origin thing breaks. **Recommendation: avoid threaded WASM; single-thread WASM or WebGPU only.**

### 3.5 Storage and download behaviour on iOS
- Safari 17+ quotas (WebKit blog, MDN): browser-app origins get up to ~60% of disk per origin, home-screen web apps the same origin quota, overall cap ~80% of disk for browsers/web-apps; QuotaExceededError on overflow. Eviction uses last-interaction time; **persistent mode (`navigator.storage.persist()`) protects the origin**. So a 80-250 MB model fits quota on phones; the risk is eviction after long disuse (ITP 7-day rule applies to script-writable storage in Safari tabs but **not** to installed home-screen apps, per WebKit's published policy **[from memory; re-verify]**), so the model may need re-downloading rarely.
- Our service worker: model files must NOT go through the precache (5 MB limit) nor the book-pack logic. Use a dedicated cache (`tct-asr-v1`) populated by the page (Cache API or OPFS) with a size/hash manifest, a resumable chunked download (HTTP Range) and a visible progress bar. HF returns `Content-Length` and supports Range. The SW `sw.ts` already answers Range requests for cached audio, same pattern.
- CSP/connect-src: nothing in `_headers` restricts; if a CSP is added later, `huggingface.co`, `cdn-lfs.huggingface.co`/`*.hf.co` and the library CDN must be allowed.
- Availability risk: third-party CDN outages, rate limits (HF anonymous download limits **[unverified]**), URL/revision changes. Mitigation: pin a commit hash in the URL, verify SHA-256, fail soft to the existing Web Speech path.

### 3.6 CPU/battery
No reliable published numbers for installed iPhone PWAs running Whisper. Expect: a few seconds of full-core WASM load per utterance (battery impact small per use, large if continuous). A model download of 80-250 MB on cellular is a real cost; require Wi-Fi confirmation. **[estimates; measure in the spike.]**

---

## 4. Non-on-device options (tradeoffs)

### 4.1 Hosted Whisper-class APIs via our Worker
| Provider / model | Price (checked 2026-11-05 via secondary sources + Cloudflare doc) | Free tier / limits |
|---|---|---|
| Groq `whisper-large-v3-turbo` | ~$0.04 per audio hour; `whisper-large-v3` $0.111/h; **10 s minimum billed per request** | Free tier (no card): 28,800 audio s/day, 20 req/min, 2,000 req/day, 7,200 audio s/hour, 25 MB files (secondary source; verify on Groq console) |
| OpenAI `whisper-1` | $0.006/min ($0.36/h) | none |
| OpenAI `gpt-4o-mini-transcribe` | ~$0.003/min | none; handles zh well in OpenAI's claims, **[unverified for Taiwan learners]** |
| OpenAI `gpt-4o-transcribe` | $0.006/min | none |
| Azure Speech STT + Pronunciation Assessment zh-TW | STT ~$1/h real-time, ~$0.36/h batch; PA priced like STT | Free F0 tier (about 5 audio hours/month, **[from memory]**) |
| Deepgram / Google Chirp | **not researched in detail**; pricing roughly $0.25-0.45/h (Deepgram Nova) **[from memory, unverified]** | |

Plug-in (all variants): a **Worker route** `POST /api/asr` (new file e.g. `worker/asr.ts` + route registration; CORS same-origin; requires a signed-in account cookie so only invited users spend quota; per-user daily cap in D1 (new migration e.g. `asr_usage(user_id, day, seconds)`); max body ~300 KB; accept `audio/webm|mp4` as recorded (iOS gives `audio/mp4`), or 16 kHz mono WAV re-encoded on-device to cut upload size and avoid format surprises; secret stored with `wrangler secret put ASR_KEY`; never expose key to the client. Response `{text, segments?}`. Client: new `lib/asrRemote.ts` implementing the same interface as the Web Speech path (returns `HeardSegment[]` for `speechMatch.ts`), selected in `voice.ts`/`wordCheck.ts`.
- **Key handling**: stored as Worker secret; request goes Worker -> provider server-side. Because `run_worker_first: true`, the Worker already fronts every request. The old workers.dev host returns 410 on `/api/*` after 2027-01-04, so only tctrainer.app is relevant.
- **Rate limits / free-tier headroom** (handful of users): a 5 s clip on Groq is billed 10 s => 500 clips/day = 5,000 s, under the 7,200 s/hour and 28,800 s/day free limits and the 2,000 req/day cap. So the free tier covers the current user base comfortably. At 100 users x 50 clips = 5,000 clips/day, the free tier is exhausted (2,000 req/day cap): paid Groq = 5,000 x 10 s = 50,000 s = 13.9 h = ~$0.56/day (~$17/month). At 1,000 users: ~$170/month on Groq, ~$750/month on OpenAI whisper-1 (5 s clips: 50,000 clips x 5 s = 69 h x $0.36). **[my arithmetic from the prices above; usage of 50 clips/user/day is an assumption.]**
- **Privacy**: audio of (possibly young) learners goes to a US third party. OpenAI API: audio transcription endpoint has no abuse-monitoring retention and data is deleted within ~30 days (per OpenAI docs summary found), API data not used for training by default **[from memory]**. Groq: **[retention policy not verified]**. For children: the owner must decide whether learners can be under 13/16; COPPA/GDPR-K implications are not analysed here (not legal advice). The current Web Speech path already sends audio to Apple/Google, so the privacy delta is "another processor, accountable to us through a privacy page and consent switch".
- **Offline**: none; falls back to tones-only.
- **Latency**: typically ~0.5-2 s round trip for short clips from a fast API (Groq especially) **[vendor claims, not measured by me]**.
- **Accessibility**: neutral; better than flaky Web Speech for users with iPhone issues. Screen-reader announcements for result as existing.
- **Failure modes**: key revoked/quota hit -> Worker returns 429; client falls back to tones-only with a clear note. Provider outage. Hallucination on silence.

### 4.2 Azure Pronunciation Assessment (not Whisper, but the only mainstream tone-aware option)
- zh-TW (Taiwanese Mandarin, Traditional) is a supported pronunciation-assessment locale per the Microsoft locale table. Granularity down to phoneme/word, accuracy/fluency/completeness scores; **prosody assessment only for en-US**; syllable-level only en-US. Whether the Mandarin phoneme scores reflect *tone* correctness is **not documented in what I found**; the docs note Mandarin phonemes are shown per character. So it may or may not catch a wrong tone. A spike would have to test with deliberately wrong-tone recordings.
- Browser SDK (JS) can run directly from the page with a short-lived token minted by our Worker (`/api/asr/token`), avoiding audio proxying through the Worker. Cost: STT-equivalent (~$1/h) with a free tier. Heavier SDK bundle (~1 MB+) **[from memory]**, lazy-load only.
- Tradeoff: closed vendor, per-use cost, audio to Microsoft, but it is the one option that directly targets learners.

### 4.3 Cloudflare Workers AI (CLEARLY LABELLED: this conflicts with "we don't host Whisper on Cloudflare")
- Workers AI hosts `@cf/openai/whisper` ($0.0005/audio min, ~41 neurons/min) and `@cf/openai/whisper-large-v3-turbo` ($0.0005/min, ~46.6 neurons/min). Free plan: 10,000 neurons/day shared across all models, reset 00:00 UTC => ~214 min of turbo audio/day free; beyond that $0.011 per 1,000 neurons on Workers Paid (verified on the Cloudflare pricing page, 2026-11-05).
- Plug-in: add `[ai] binding = "AI"` in `wrangler.jsonc`, route `POST /api/asr` calls `env.AI.run('@cf/openai/whisper-large-v3-turbo', {audio: base64, language: 'zh', initial_prompt: '...'})`. No external key, no new vendor, same account, easiest to build and cheapest. Free headroom: ~2,500 five-second clips/day.
- Why it conflicts: this is Cloudflare running Whisper for us, which the owner said he'd prefer to avoid. Also free-plan Worker CPU/request body limits apply (small clips are fine). Mention to the owner that, in effect, it is just another hosted API with the best price and the least new infrastructure. **Not a recommendation; owner decides.**
- Privacy: audio stays within Cloudflare (which already serves the app and D1), no extra processor. Cloudflare says Workers AI doesn't train on customer data **[from memory]**.
- Quality: same Whisper turbo as Groq (no Taiwan fine-tune available there that I verified).

### 4.4 Hybrid (on-device when capable, remote otherwise)
Capability detection at opt-in time: WebGPU present (`navigator.gpu`), iOS >= 26 or desktop, `navigator.deviceMemory` (not on Safari), free storage via `navigator.storage.estimate()`, and a one-time 3-second benchmark of the encoder to measure real latency; pick `on-device small/base`, else `remote`, else `Web Speech` (today). A single `AsrEngine` interface (`start()`, `stop()`, `onResult(HeardSegment[])`) lets `Speak.tsx`/`SpeakLine.tsx` stay unchanged apart from engine selection in `voice.ts`.

---

## 5. Options compared

| # | Option | Accuracy for zh-TW (expected) | Download | Latency | Privacy | Cost @ handful / 100 / 1000 users | Offline | Effort | Tone info |
|---|---|---|---|---|---|---|---|---|---|
| A | Keep Web Speech only (today) | Vendor-tuned, good on desktop Chrome/Android, flaky on iOS PWA | 0 | 0.3-1 s | Apple/Google | $0 | No (except desktop Chrome local pack) | 0 | None |
| B | On-device Whisper tiny/base (transformers.js, WASM/WebGPU) | Weak (untuned CER ~22-32%) | 40-80 MB opt-in | seconds on WASM iPhones **[unverified]** | Best (nothing leaves device) | $0 / $0 / $0 (+ CDN is HF's) | **Yes** after download | ~6-10 agent-days | None |
| C | On-device Whisper small (int8) | Better; unknown for learners | ~250 MB | slower; memory risk on older iPhones | Best | $0 | Yes | +2-3 days over B plus device testing | None |
| D | On-device non-Whisper (SenseVoice/Paraformer via sherpa-onnx WASM) | Better than Whisper on zh benchmarks (mainland) | ~230 MB int8 | seconds **[unverified]** | Best | $0 | Yes | ~8-12 days (new runtime) | None |
| E | Hosted: Groq whisper-large-v3-turbo via Worker | Good (large-v3-turbo) | 0 | ~1-2 s | Audio to Groq | $0 / ~$17 mo (past free cap) / ~$170 mo | No | ~3-5 days | None |
| F | Hosted: OpenAI gpt-4o-mini-transcribe / whisper-1 | Good | 0 | ~1-3 s | Audio to OpenAI (30-day deletion claim) | ~$1-8 mo / ~$40-150 mo / hundreds | No | ~3-5 days | None |
| G | Cloudflare Workers AI whisper-large-v3-turbo (conflicts with owner preference) | Good (same model as Groq) | 0 | ~1-2 s | Stays at Cloudflare | $0 / ~$0-10 mo / ~$100 mo | No | ~2-3 days | None |
| H | Azure Pronunciation Assessment zh-TW | Good STT; phoneme scoring | 0 (SDK lazy ~1MB) | ~1-2 s | Microsoft | $0 (free tier) / ~$50-100 mo / ~$500+ | No | ~4-6 days | Possibly (unverified) |
| I | Hybrid (B/C + E or G + A) | Best available per device | 0 or 40-250 MB | varies | opt-in choice | as above | partly | ~10-15 days | None |

Cost columns use my assumption of ~50 five-second attempts per active user per day, which is probably high for a trainer; real cost will be a fraction. Prices from sources listed at the end; recheck before committing.

---

## 6. Per-option plug-in, UX, risks (condensed)

### Common work for any new ASR option (about 2-3 days)
- `app/src/lib/asr/engine.ts`: interface `AsrEngine { available(): Promise<Availability>; transcribe(blob|Float32Array, opts:{target?:string; lang:'zh'}): Promise<HeardSegment[]> }`.
- Integrate in `voice.ts` (after `Recorder` stop, pass the recorded clip, which is already captured for the tone analysis) instead of the live `SpeechRecognition` session; keep Web Speech as engine A. Result feeds `speechMatch.ts` unchanged (its alternatives/final shape: one segment, alternatives=[text]).
- Settings: new `asrEngine` pref in `lib/settings.ts` (`auto | webspeech | device | remote | off`) with explanation text in the style of `WordCheckNotice`; extend `wordCheck.ts` views.
- Decode path: `MediaRecorder` blob (`audio/mp4` on iOS) -> `AudioContext.decodeAudioData` -> resample to 16 kHz mono Float32 (needed on-device; remote can send the original blob). The app's analysis context lives in `lib/audioContext.ts` and already decodes clips for pitch.
- Unit tests: pure parts (engine selection, result mapping, quota/cap logic in Worker) in vitest; Worker route tested in `worker/` tests with a fake provider.

### Option B/C (on-device Whisper) specifics
- Files: `app/src/lib/asr/whisperDevice.ts` (dynamic `import('@huggingface/transformers')` so it is code-split and never in the main bundle; package must be added as a dependency, **CLAUDE.md restricts heavy dependencies in `app/package.json` — this needs the owner's go-ahead, or load the library from a pinned CDN URL at runtime inside a Web Worker `asr.worker.ts`**), `asrModelStore.ts` (download/verify/cache with progress), `ModelDownload` UI in Settings, `sw.ts` unchanged except to never precache model files.
- UX: Settings -> "Better word check (on this device)": explains size (e.g. 78 MB), Wi-Fi advice, estimates; progress bar; "Remove download" button; first-run warm-up (model load 3-10 s, shown as "Getting ready..."); during recognition show the existing spinner in `SpeechResult`.
- Risks: iOS memory kills; WebGPU shader compile jank; old iPhones slow; HF availability; accuracy disappoints. Fallback: Web Speech.
- Accessibility: large progress/status text, not dependent on colour, announce completion via `aria-live`.

### Option E/F/G (remote) specifics
- Files: `worker/asr.ts`, route in worker index, D1 migration for usage caps (apply by hand per CLAUDE.md), `app/src/lib/asr/remote.ts`, Settings consent text. Consent: explicit opt-in switch "Send my recording to <provider> for word checking", stating retention.
- Testing in CI: Worker unit tests with mocked provider; e2e with the route stubbed. Cost guard: global daily cap env var as kill-switch.
- Risks: surprise bills (mitigate with caps and provider-side spend limits), vendor outage, privacy concerns.

### Option D (SenseVoice/Paraformer)
- sherpa-onnx ships a WASM build (HF Spaces demos exist: Chinese+English, SenseVoice with VAD). Models ~230 MB int8 (SenseVoice-Small `model.int8.onnx` ~229 MB; Paraformer-large int8 ~227 MB; there are smaller streaming zipformer zh models ~14M params, tens of MB, **[sizes unverified]**). Apache-2.0 for code; **weights licences vary (SenseVoice: FunASR model licence, check terms; unverified)**. Mainland-trained, which affects Taiwan vocabulary/accent. Integration cost is higher than transformers.js (own glue code, WASM threads question). Good candidate for the spike's "accuracy ceiling for on-device" comparison; likely not for production on iPhones because of size.

---

## 7. Testing plan

### Accuracy set (build once, reuse for every option)
- **Own lesson audio**: the app ships native-speaker/TTS audio for books in `app/public/audio` and `lessons/*.json` with known transcripts. Run each engine on these clips: expected near-100%; verifies plumbing and Traditional/Simplified folding. Measure CER via the same `speechMatch.ts`.
- **Owner recordings** (key): ask the owner (and willing learners, with consent) to record ~60 lines: each of 20 lesson lines said (a) correctly, (b) with one deliberate wrong tone, (c) with a typical learner error (e.g. 2nd for 3rd tone). Label ground truth. This is the only way to measure "false pass on mispronunciation", the metric that actually matters here.
- **Common Voice zh-TW** (CC0, Taiwan accent) for a larger native baseline of the engines' CER (per the earlier note).
- Metrics: CER, line pass rate under the current pass rule, false-pass rate on tone-wrong takes, median latency, p95 latency, peak memory.

### Headless Chrome
- Node + puppeteer under `e2e/` (as for existing suites): use `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=clip.wav` to feed lesson audio as the microphone; verify the full flow (consent -> download progress -> cached -> recognise -> result UI -> removal). WebGPU in headless Chrome is flaky (SwiftShader); test the WASM path headlessly, WebGPU on a headed desktop machine.
- Mock HF with a local server serving a tiny fake model for CI so CI never downloads 80 MB. Real-model run only as a manual/nightly job.
- Worker tests with vitest for the `/api/asr` route, cap logic, auth, and size limits.

### Real iPhone (owner/real device; CLAUDE.md says those are the owner's)
- Matrix: oldest supported iPhone, a mid one, newest on iOS 26+; run in installed PWA mode, not Safari tab. Capture: download time, storage persistence after a day and after killing the app, time to first result, memory-kill rate (10 consecutive recordings), thermal feel, battery % per 20 attempts, behaviour while locked/background, and the audio-session bug (play audio then record).
- A hidden `/diag/asr` page in the spike build that prints these numbers for the owner to screenshot.

---

## 8. Recommendation and phased plan

**Recommendation**: Do not replace the F0/tone pipeline and do not drop Web Speech yet. Add an **opt-in "Better word check" engine layer** and start with whichever of {remote Whisper-class API, on-device Whisper base/small} the spike shows is best. My leaning, given the owner's constraints and the data above:
1. The **on-device option the owner would accept (HF download)** only makes sense with Whisper **small**-class quality, but that is ~250 MB and risky on older iPhones; **base** (~78 MB) is likely disappointing for learner Mandarin. So run a genuine head-to-head before building the full thing.
2. If the spike shows base is not good enough, then the honest options are: stay with Web Speech (A), or accept a hosted engine (E/F, or G with the stated conflict) as an opt-in fallback with a privacy notice.
3. Treat Whisper as a **recognition improvement, not a pronunciation scorer**. If the owner wants real pronunciation/tone feedback beyond the F0 pipeline, the realistic upgrade is the trained tone model from the Oct 2026 note and/or testing Azure Pronunciation Assessment zh-TW.

### Phases
- **Phase 0, spike (2-3 agent-days, no app change, no commit to production)**: standalone test page (not shipped) running whisper-tiny/base/small via transformers.js and the same audio through Groq/OpenAI/Workers AI APIs from a local script; build the accuracy set; measure CER, false-pass, latency on desktop headless + owner's iPhone. Output: a table and a go/no-go per option. Includes Azure PA zh-TW wrong-tone probe (half a day) if the owner is interested in tone feedback.
- **Phase 1, opt-in beta (5-8 agent-days)**: `AsrEngine` abstraction, Settings switch, chosen engine(s), model download manager or Worker route + D1 caps, consent text, telemetry-free local diagnostics, unit + e2e tests, docs. Invite 3-5 learners; collect outcomes (anonymous counts of pass/fail by engine, opt-in).
- **Phase 2, widen (3-5 agent-days)**: tuning (prompting, VAD trimming, hallucination filters, short-window encoder), hybrid auto-selection, storage persistence prompts, "remove download" and low-storage handling.
- **Phase 3, default (2-3 agent-days + owner decision)**: make the better engine the default where capable; Web Speech remains the fallback; update `research/` and README.

Effort numbers are rough agent-hour estimates for me working with tests; exclude owner device-testing time and lesson-content work.

---

## 9. Clarifying questions for the owner

1. **Devices**: what is the oldest iPhone model/iOS version among your learners (and does anyone use Android or Firefox)? iOS < 26 means no WebGPU; iPhone 11/12-class phones will be slow with WASM Whisper.
2. **Download tolerance**: is a one-time ~40-80 MB (tiny/base) acceptable? ~250 MB (small)? Over Wi-Fi only? Is losing it to storage eviction and re-downloading acceptable?
3. **What does "good" mean?** (a) "the app understood the words I said" (sentence transcription), (b) per-character/syllable timing, (c) per-syllable tone score, (d) initials/finals feedback. Whisper only helps (a), partly (b).
4. **Strictness policy**: should a tone error with the right words pass the word check (Whisper often auto-corrects it)? Should Taiwan-style mergers (zh=z, -eng=-en, etc.) always count as correct (the app currently credits them as sound-alike)? Should we bias recognition towards the target line (kinder) or leave it free (stricter)?
5. **Privacy/children**: are any learners under 13/16? Are you comfortable sending recordings to a third party (Groq/OpenAI/Microsoft) with an explicit consent switch? Is "stays inside Cloudflare" (Workers AI) materially better for you given your "we don't host models" stance, or is the stance about operations/cost rather than privacy?
6. **Budget**: is a small monthly spend acceptable (e.g. up to ~$5-20/month) if usage grows, or must everything stay at $0? Would a hard daily cap that falls back to tones-only be fine?
7. **Dependencies**: CLAUDE.md says no heavy dependencies in `app/package.json`. May the on-device path add `@huggingface/transformers` (code-split, lazy) or should it load from a pinned CDN at runtime?
8. **Offline**: how important is word checking while offline (this is the strongest argument for on-device)?
9. **Recordings for the test set**: can you and a couple of learners record the ~60 test lines (correct/wrong-tone/learner-error), and can we keep them in a git-ignored `.work/` folder?
10. **Tone feedback scope**: do you want us to also test Azure Pronunciation Assessment zh-TW, or invest in the trained tone model from the earlier note instead?

---

## 10. What I could not verify (be sceptical of these)
- No iPhone benchmarks of Whisper in a WASM/WebGPU installed PWA (latency, memory kills, battery) were found; all such numbers are estimates.
- Whether installed home-screen PWAs get the same WebGPU limits and storage persistence as Safari tabs.
- Exact transformers.js merged-model download totals per Whisper size (my sums come from the HF file listings and are +/-20%); the transformers.js v4 details come from a single secondary source.
- Whisper-small Mandarin CER; any multilingual distilled Whisper; whether Breeze-ASR-25 is hosted anywhere cheap (it is ~1 GB so not on-device).
- Groq's current free-tier limits and retention policy (secondary sources only), Deepgram/Google pricing, Azure free-tier size, whether Azure zh-TW phoneme scoring reflects tone errors.
- Licences of SenseVoice/Paraformer/sherpa KWS model weights.
- iOS Web Speech behaviour in installed PWAs: found in third-party write-ups only, not reproduced.
- Word-timestamp accuracy of Whisper for Mandarin characters.

## Sources
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Groq Whisper turbo: https://groq.com/whisper-large-v3-turbo-now-available-on-groq-combining-speed-quality-for-speech-recognition/ ; free tier summary https://dev.to/build996/free-whisper-api-groq-deepgram-assemblyai-compared-562m
- OpenAI transcription pricing summaries: https://diyai.io/ai-tools/speech-to-text/openai-whisper-api-pricing-2026/ ; data usage https://developers.openai.com/docs/guides/your-data
- HF ONNX Whisper repos: https://huggingface.co/onnx-community/whisper-tiny , /whisper-base , /whisper-small , /whisper-large-v3-turbo
- Transformers.js WebGPU guide: https://huggingface.co/docs/transformers.js/guides/webgpu ; Whisper WebGPU/iOS 26 summary https://callsphere.ai/blog/vw9e-webgpu-ai-inference-browser-voice-2026
- Whisper simplified/traditional prompting: https://github.com/openai/whisper/discussions/277
- SenseVoice / FunAudioLLM: https://arxiv.org/pdf/2407.04051 ; SenseVoice INT8 ONNX https://huggingface.co/DennisHuang648/SenseVoiceSmall-onnx ; sherpa-onnx https://github.com/k2-fsa/sherpa-onnx ; Paraformer https://k2-fsa.github.io/sherpa/onnx/paraformer/index.html
- Breeze-ASR-25: https://huggingface.co/MediaTek-Research/Twister ; GGML https://huggingface.co/MomoSoft/Breeze-ASR-25-ggml
- whisper.cpp WASM: https://github.com/fraxy-v/whisper.cpp/blob/master/examples/whisper.wasm
- MMS forced alignment ONNX: https://huggingface.co/Vivek2259/mms-fa-mm8
- Azure Pronunciation Assessment: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-pronunciation-assessment
- WebKit storage policy: https://webkit.org/updates ; MDN quotas https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- Chrome on-device Web Speech: https://caniuse.com/mdn-api_speechrecognition_processlocally ; https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally
- iOS Web Speech issues: https://www.technetexperts.com/ios-safari-web-speech-api-bug-fix/
- Earlier repo notes: `research/pronunciation-and-tones.md`
