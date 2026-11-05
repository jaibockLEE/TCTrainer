# Whisper addendum: on-device candidates, library weight, offline download, 60/40 scoring (research, 2026-11-06)

Builds on `research/whisper-options.md` (2026-11-05). Research only: no app code was changed, nothing was built or installed, and nothing was run on a phone.

Owner's answers this addendum assumes: iPhones from roughly the last 5 years (A12/A13 and newer) plus desktop Chrome and some Android; a model download up to ~250 MB on Wi-Fi is fine; "good" = words recognised plus the existing F0 tone analysis; a passing-score calculator (60% words / 40% tone, Taiwan sound mergers always correct, partial credit) is being built by someone else; learners are 13+, recordings may only go to a third party behind a consent switch, on-device preferred; budget $0; offline use is a priority.

Labels used below: **[V date]** = verified from a page fetched on that date; **[S]** = from a search-result summary I did not open in full; **[M]** = from memory, not re-checked; **[E]** = my estimate. Treat [M] and [E] as hypotheses for the Phase 0 spike.

---

## 0. TL;DR (decision-oriented)

1. **No candidate is both under 250 MB and clearly good enough for learner Mandarin without testing.** The realistic shortlist for Phase 0 is: Whisper-base int8 (77 MB, safe but weak), Whisper-small int8 (~250 MB, mid), a community **Taiwan Mandarin fine-tune of Whisper-small** (same size, Traditional output, claimed CER ~10% on Common Voice zh-TW, but fine-tuned in-domain), and **SenseVoice-Small int8** (237 MB model + ~11 MB runtime, best published Mandarin accuracy per MB, non-autoregressive so likely the fastest per clip, Simplified output which the app already folds).
2. **Library weight is not the problem; model weight is.** The JS libraries are small (transformers.js main bundle 456 KB minified, onnxruntime-web WebGPU loader 71 KB). The expensive parts are the **ONNX Runtime WASM binary (14.8 MB CPU-only, 29.5 MB with WebGPU/JSEP)** and the model. All of it can be lazy-loaded so non-opt-in users pay nothing. Details in section B.
3. **Offline design hinge: only offer the download inside the installed home-screen PWA.** WebKit deletes script-writable storage (IndexedDB, Cache Storage, service-worker registrations) after 7 days without interaction in a Safari tab, but exempts home-screen web apps [V 2026-11-06, WebKit]. A 250 MB download in a Safari tab can silently vanish.
4. **Azure Pronunciation Assessment cannot be confirmed as doable at $0** and tone scoring for zh-TW is not documented (section F).
5. **Recommended path**: keep Web Speech as default, run the free Phase 0 spike (section E) to pick between SenseVoice-int8 and Whisper-small(-zh-TW fine-tune), then build the engine abstraction + offline download manager, and ship "Offline word check (beta)" behind the Settings switch. Do not make any on-device engine the default until the spike numbers are in.

---

## A) Per-model decision table (up to ~250 MB)

Download = what the browser must fetch for the model files (tokenizer/config of a few MB excluded unless stated). Runtime = what must additionally be fetched (section B). File sizes are from Hugging Face file listings fetched 2026-11-06 [V].

### A.1 Condensed table

| Candidate | Model download | Runtime needed | Mandarin accuracy (named benchmark, source) | Traditional output | RAM while running | Licence |
|---|---|---|---|---|---|---|
| **Whisper tiny int8** (multilingual; `.en` is useless for Mandarin) | 40.8 MB (enc 10.1 + merged dec 30.7) | transformers.js + ORT WASM (14.8 MB) | AISHELL CER ~32% untuned [M, from earlier note citing arXiv 2509.23833, not re-opened]. Not usable for learners. | Unpredictable; fold in app | [E] 200-400 MB | MIT [M] |
| **Whisper base int8** | 76.9 MB (enc 23.2 + dec 53.7) | same | AISHELL CER ~22% untuned [M, same source]. Marginal. | Unpredictable; fold | [E] 300-500 MB | MIT [M] |
| **Whisper small int8** | 249 MB (enc 92.3 + dec 157) | same | FLEURS Mandarin zero-shot CER 25.84% [S, search summary of an arXiv comparison paper; not opened] (same source: medium 16.06%). FLEURS is read speech, mainland and Taiwan mix not stated. | Unpredictable; fold | [E] 0.9-1.6 GB, risky on 3-4 GB phones | MIT [M] |
| Whisper small **q4** or bnb4 | 299 / 287 MB (q4 dec is bigger than int8 in these repos) | same | same as small | same | same | over budget, skip |
| Whisper small **fp16** | ~486 MB (enc 177 + dec 309) | same | slightly better than int8 | | | over budget |
| **Whisper small, Taiwan fine-tune** (community: e.g. `JacobLinCool/whisper-small-tw2`, `jun-han/whisper-small-zh-TW`; an ONNX conversion of a different Chinese fine-tune exists: `ianzh0/whisper-small-chinese_base-onnx`) | ~250 MB if converted to int8 ONNX (we would convert; **[E]** conversion = 0.5 day) | same | Model cards report CER 9.75-10.07% on **Common Voice zh-TW** after fine-tuning on Common Voice 11/16 [S]; this is in-domain (same corpus family), so optimistic. Real Taiwan accent evidence, but not learner speech. | **Traditional by training** | as small | Varies per card [unverified]; check each |
| **Whisper large-v3-turbo** | 574 MB (whisper.cpp Q5_0) [V] | | FLEURS zh CER 6.88% [S, whispernotes.app blog] | | | **too big** |
| **Whisper via whisper.cpp WASM** tiny q5_1 / q8_0 | 32.2 / 43.5 MB [V] | whisper.cpp wasm (~few MB, SIMD, [E]) | same weights as above, small quantisation loss | same | [E] similar | MIT |
| whisper.cpp base q5_1 / q8_0 | 59.7 / 81.8 MB [V] | same | same as base | | | |
| whisper.cpp small q5_1 / q8_0 | **190 MB** / 264 MB [V] | same | same as small. **q5_1 at 190 MB is the smallest "small"** and is a point for whisper.cpp | | [E] 0.7-1.2 GB | |
| **SenseVoice-Small int8** (sherpa-onnx) | 237 MB model + 316 KB tokens [V HF listing 2026-11-06] | sherpa-onnx WASM (11.4 MB wasm + 95 KB glue) [V HF Space listing, via search result] | AISHELL-1/2, WenetSpeech, Common Voice reported better than Whisper-large-v3 on Chinese/Cantonese [V, model card; numbers are images, not text]. Paper (arXiv 2407.04051): CER 10.78% vs large-v3 12.55% on a zh set [M, earlier note]. FunASR "historical record, incomplete provenance": 7.81% CER vs Whisper-large-v3 20.02% on a 184-file Chinese set [V 2026-11-06, with that caveat]. **No Taiwan-accent number found.** | Simplified; fold in app (already done) | [E] 0.6-1.0 GB | FunASR model licence (permits use with attribution) [M, unverified: read before shipping] |
| **Paraformer-large int8** (zh/en) | ~227 MB [M, earlier note; the sherpa page I tried returned 404, so unverified] | sherpa-onnx WASM | FunASR set CER 10.18% [V, same caveat as above]; AISHELL-1 ~2-3% in the literature [M] | Simplified | [E] 0.6-1.0 GB | FunASR licence [M] |
| Smaller sherpa zh streaming zipformer / paraformer-small | tens of MB [M, sizes unverified] | sherpa-onnx WASM | mainland read speech, worse than SenseVoice; no verified numbers | Simplified | [E] <400 MB | Apache-2.0 code, check weights |
| **Qwen3-ASR-0.6B int8** (sherpa-onnx) | **937 MB** (frontend 42 + enc 174 + dec 721) [V] | sherpa-onnx | AISHELL-2 CER 3.15%, AISHELL-1 3.7% [S]. Best accuracy seen, but | | | Apache-2.0 [S] |
| Breeze-ASR-25 (Taiwan, large-v2 fine-tune) | ~1.0-1.1 GB in every format [from earlier note] | | 19% error reduction vs large-v2 on CommonVoice16 zh-TW [V 2026-11-06, model card]; trained on synthetic Chinese speech | Traditional | | Apache-2.0 |

Takeaways: Qwen3-ASR, Breeze and large-v3-turbo are the accuracy leaders but 575 MB-1 GB, so out under the 250 MB cap. Under the cap, the **only plausible "good" tier is Whisper-small-class or SenseVoice int8**, both at the very edge of 250 MB.

### A.2 Latency and real-time factor (RTF = processing time / audio time; lower is better)

I found **no published iPhone benchmark** for any of these in a browser. Everything iPhone-related is an estimate.

| Candidate | Desktop (modern laptop CPU, WASM) | iPhone A17 / A15-A16 / A12-A13 (WASM, iOS < 26 has no WebGPU) |
|---|---|---|
| Whisper tiny/base | whisper.cpp WASM README: ~2-3x real time on a modern CPU for tiny/base [S, offlinetts.com summary of the upstream README]. The encoder always processes a 30 s padded window, so a 3 s clip costs the same as 30 s; plan on ~1-3 s per clip [E]. | [E] A17 ~2-4 s, A15-A16 ~3-6 s, A12-A13 ~6-12 s per clip for base. Tiny about half. |
| Whisper small | [E] 4-10 s per clip WASM; ~1-2 s with WebGPU on a discrete or Apple GPU | [E] A17 ~8-15 s, A12-A13 likely 20+ s or out-of-memory kill. Unusable on A12/A13 in my estimate. |
| SenseVoice-Small int8 | FunASR historical benchmark: 17.2x real time on CPU (native, batch), vendor claim of 70 ms for 10 s audio (hardware not stated) [V 2026-11-06]. Non-autoregressive and handles variable length, so a 3 s clip should be well under 1 s native; WASM is typically 2-4x slower than native [E] so ~0.5-1.5 s. | [E] A17 ~1-2 s, A12-A13 ~2-5 s. The best latency profile of the lot because there is no 30 s padding and no token-by-token decoding. |
| whisper.cpp WASM | same as above; has `audio_ctx` option to shorten the encoder window for short clips, which can cut cost several-fold [M] | same [E] |

Single-threaded WASM only (see B.4). All iPhone figures must be replaced by Phase 0 measurements.

### A.3 Platform requirements per candidate

| Requirement | Whisper (transformers.js / ORT) | whisper.cpp WASM | SenseVoice / Paraformer (sherpa-onnx WASM) |
|---|---|---|---|
| Minimum iOS / Safari | iOS 16.4+ for WASM SIMD [M]; WebGPU only iOS/Safari 26+ [from earlier note, single secondary source]. iPhone XS/XR (A12) cannot run iOS 26 [M], so they are WASM-only; A13+ (iPhone 11) can [M]. | iOS 16.4+ (SIMD128 required) [S, upstream README] | iOS 16.4+ assumed for SIMD [E] |
| WebGPU | Optional speed-up, flaky: reports of page reloads mid-generation on iPhone Safari and of corrupted Whisper output on some Apple Silicon WebGPU drivers [S]. Use WASM as the default. | Not supported | Not supported |
| WASM threads (SharedArrayBuffer) | Needs COOP/COEP; **avoid** (breaks cross-origin embeds; Worker can set headers but risk is high) | Same | Same; the prebuilt demo works single-threaded [E] |
| Installed-PWA caveats | Memory ceiling and storage rules differ from Safari tab; whether WebGPU limits are identical in installed PWAs is unverified. Mic permission in installed PWAs re-prompts per launch on some iOS versions [M]. Audio session conflict with playback exists already (`audioSession.ts`). | same | same |
| Memory kill risk | iOS kills the page without a JS exception; ~3-4 GB RAM phones (XR 3 GB, XS/11/SE2 3-4 GB [M]) make small/SenseVoice borderline | same | same |

---

## B) How heavy is the on-device library? (Q7)

### B.1 Verified package numbers (npm registry JSON + jsDelivr file listings, fetched 2026-11-06 [V])

| Item | Size |
|---|---|
| `@huggingface/transformers` 4.3.2, whole npm package unpacked | 9.99 MB (includes node variants; not what a browser fetches) |
| `dist/transformers.web.min.js` (what the browser needs) | **456,110 bytes (445 KB)** minified, uncompressed; gzip/brotli roughly 110-140 KB [E] |
| its runtime dependency `onnxruntime-web` | pinned `1.31.0-dev.20260914-...` in 4.3.2; latest stable 1.31.1 |
| `onnxruntime-web` 1.31.1, whole npm package unpacked | 150.6 MB, 511 files (irrelevant to a browser; contains every variant) |
| `ort.wasm.min.mjs` (CPU-only loader) | 53.7 KB |
| `ort.webgpu.min.mjs` (WebGPU+CPU loader) | 70.7 KB |
| `ort.webgl.min.mjs` / `ort.min.mjs` / `ort.all.min.mjs` | 474 KB / 372 KB / 823 KB |
| `ort-wasm-simd-threaded.wasm` (CPU, SIMD; runs single-threaded when not cross-origin isolated) | **14,848,852 bytes (14.8 MB)** |
| `ort-wasm-simd-threaded.jsep.wasm` (adds WebGPU "JSEP") | **29,520,971 bytes (29.5 MB)** |
| `ort-wasm-simd-threaded.jspi.wasm` | 17.9 MB |
| `ort-wasm-simd-threaded.asyncify.wasm` | 28.7 MB |
| `ort-wasm-simd-threaded.jsep.mjs` loader glue | 46.9 KB |
| sherpa-onnx WASM ASR demo build (Hugging Face Spaces, listed via search 2026-11-06) | `.wasm` 11.4 MB + `.js` ~95 KB + `.data` (model packed in) 241 MB for the SenseVoice VAD+ASR Space; the English streaming Space has `.data` 74.2 MB [S] |
| whisper.cpp wasm | The upstream example builds one JS+WASM bundle; size not fetched. [E] 2-5 MB. Models separate, see A.1 (tiny q5_1 32.2 MB ... small q5_1 190 MB [V]) |

Transfer (compressed) sizes were not measured. WASM compresses well on Cloudflare (brotli); [E] 14.8 MB -> about 4-5 MB, 29.5 MB -> about 8-10 MB. The ONNX model files are already int8 and compress badly (~0-10%). Phase 0 should record real `Content-Length`/`transferSize`.

### B.2 What has to be downloaded and cached, per option

| Option | Runtime (JS + WASM) | Model | Total to cache | Notes |
|---|---|---|---|---|
| Whisper base int8, CPU/WASM | 0.45 MB + 14.8 MB | 76.9 MB | **~92 MB** | safest |
| Whisper base int8, with WebGPU | 0.45 + 29.5 MB | 76.9 MB | ~107 MB | GPU optional; cache only if device passes a probe |
| Whisper small int8 | 15.3 MB | 249 MB | **~265 MB** | slightly over the 250 MB budget once the runtime is counted |
| whisper.cpp small q5_1 | ~3 MB [E] | 190 MB | **~193 MB** | the only "small" under the budget |
| SenseVoice int8 via sherpa-onnx | ~11.5 MB | 237 MB | **~249 MB** | exactly at the budget |
| Whisper tiny int8 | 15.3 MB | 40.8 MB | ~56 MB | too weak for Mandarin |

Quantisation levels (HF `onnx-community`, [V]): int8/uint8/"quantized" are all the same size; q4 and bnb4 reduce the encoder but **the merged decoder is larger in q4 than int8** for tiny/base/small, so int8 is the smallest usable choice; fp16 roughly doubles. Use `encoder_model_int8.onnx` + `decoder_model_merged_int8.onnx` only (do not also download `decoder_with_past`).

### B.3 Memory (RAM) on phones

No measured numbers found. Estimates [E]: ORT arena roughly 2-3x the int8 weight size at peak (weights, graph optimisation copy, activations), plus the 30 s padded mel spectrogram and KV cache. So base ~300-500 MB, small ~0.9-1.6 GB, SenseVoice ~0.6-1.0 GB. iOS per-tab limits are unpublished and device dependent (roughly 1/3-1/2 of physical RAM before a jetsam kill [M]). Conclusion: base is safe on all target phones; small and SenseVoice should be gated by a Phase 0 memory test on the oldest owned iPhone (A12/A13, 3-4 GB). A mitigation: run inference in a dedicated Web Worker, create the session lazily, **release it (`session.release()`) after a period of inactivity**, and never keep it resident while the learner is in non-speaking exercises.

### B.4 Threads, WebGPU and the 25 MiB Worker limit

- Threaded WASM needs `crossOriginIsolated`, which our app is not (no COOP/COEP). Single-thread is slower (the benchmarks above assume it) but safe. Recommendation: do not turn on isolation for this feature.
- **Hosting the runtime ourselves**: Cloudflare Workers static assets have a per-file size limit of 25 MiB [M, verify on the Cloudflare limits page before relying on it]. The 14.8 MB CPU WASM fits; the 29.5 MB JSEP build **does not**. Options: serve the WebGPU build from a pinned jsDelivr URL (cached into the offline store at download time), or ship CPU-only. CPU-only is the simpler path and matches the "WASM first" recommendation.
- By default transformers.js loads WASM from jsDelivr at runtime [M]; for offline use we must instead cache the files and point `env.backends.onnx.wasm.wasmPaths` to our own path.

### B.5 Lazy loading: yes, nothing is paid by users who never opt in

- App code: `const { pipeline } = await import('@huggingface/transformers')` inside the engine module compiles to a separate Vite chunk, never part of the main bundle and never precached (the PWA precache is limited to `js/css/html/png/svg/json` up to 5 MB; a 456 KB chunk would be precached by the glob unless excluded: add `asr*` to `globIgnores` in `vite.config.ts`).
- **Dependency policy**: CLAUDE.md says no heavy dependencies in `app/package.json`. Two compliant options: (1) put the ASR code in a separate tiny workspace/package that is built into `dist/asr/` only; (2) **do not add npm dependencies at all**: at "Download for offline" time fetch pinned, hash-checked files from jsDelivr (`transformers.web.min.js`, `ort-wasm-simd-threaded.wasm` and its `.mjs`) into the `tct-asr-v1` cache and load them with `import()` from a service-worker-served path (`/__asr/...`). Option 2 keeps `package.json` untouched and also gives offline use. I recommend option 2, subject to the owner's OK.
- The Web Worker (`asr.worker.ts`) keeps inference off the UI thread and lets us terminate it to free memory.

---

## C) Offline-first "Download for offline" design

### C.1 Storage facts (iOS / WebKit)

Verified 2026-11-06 from the WebKit storage-policy post and tracking-prevention page [V]:
- Browser apps (Safari): origin quota up to 60% of disk, overall up to 80%. "Other apps": 15% / 20%. Cross-origin frames get 10% of the origin quota. **I could not verify from the fetched text which bucket installed home-screen apps fall in**; the earlier note assumed the browser bucket. Either way a 250 MB model fits on any 64 GB+ phone; handle `QuotaExceededError`.
- `navigator.storage.persist()`: WebKit grants it by heuristic, for example for a Home Screen Web App; persistent storage is excluded from eviction. Default storage is "best effort" and can be evicted under pressure (LRU by origin).
- **ITP 7-day cap**: all script-writable storage (IndexedDB, LocalStorage, Cache Storage, service-worker registrations) is deleted after 7 days of no user interaction in Safari. **"The first-party domain of home screen web applications is exempt from ITP's 7-day cap."** So: installed PWA = safe from the 7-day cap; Safari tab = not.
- OPFS: supported in Safari for several years with synchronous access handles in workers; `createWritable` support arrived later [M, verify]. Chrome desktop/Android: OPFS fully supported, quota is a fraction of free disk [M].

### C.2 Where to store (recommendation)

| Store | Pros | Cons | Verdict |
|---|---|---|---|
| Cache Storage | Natural fit for service-worker serving of model files; transformers.js uses it by default | No partial-entry resume (a Response is complete or absent); whole-file buffering on put for big bodies can spike memory | Final home for completed files |
| OPFS (in a worker) | Random-access writes at offsets = ideal for resumable chunk assembly; no base64 overhead | Slightly newer API; behaviour on old iOS must be tested | **Staging area for in-progress downloads** |
| IndexedDB | Works everywhere, chunk records easy | Large blob quirks on older iOS; extra copy on assemble | Fallback if OPFS is missing |

Plan: download in Range chunks (e.g. 8 MiB) into OPFS (fallback IndexedDB), verify, then expose to the engine either via Cache Storage (so the unmodified transformers.js cache path works) or by reading the files into an `ArrayBuffer` for `ort.InferenceSession.create`. Keep a **manifest** (`asr-manifest.json`: engine, version, per-file URL pinned to a Hugging Face commit hash, byte size, SHA-256, per-chunk SHA-256) in the same store. HF resolves `/resolve/<commit>/file` to a CDN with CORS and `Accept-Ranges` [M, from earlier note; verify in Phase 0 incl. anonymous rate limits].

### C.3 Resumable, verified download

1. Pre-flight: `navigator.storage.estimate()` (needs free = model size x 2.2 during assembly in the worst case, 1.1x with OPFS offsets), `navigator.storage.persist()` request (after the user taps Download; it is a user-gesture-friendly moment), battery/Low Power Mode hint if available (not on Safari).
2. For each file: HEAD for size, then sequential or 2-parallel Range requests; write chunk at offset into OPFS; record `{file, nextChunk}` after each chunk in a small journal (IndexedDB or a JSON file) so a killed app resumes at the next chunk. Retry with exponential backoff; on 200 instead of 206 restart that file.
3. Verify: per-chunk SHA-256 (Web Crypto `crypto.subtle.digest`; fine for 8 MiB chunks) against the manifest, then a final whole-file size check. A whole-file SHA-256 of 237 MB in one call needs a 237 MB buffer on a phone; avoid, use chunk hashes (we generate them once with a script; Hugging Face also publishes a LFS sha256 per file for a one-off cross-check).
4. Only after all files verify, flip `installed: true` in the manifest atomically. Never run partial models.
5. Keep the old model until a new version finishes (A/B swap), then delete the old.

### C.4 Network / metered hints

The Network Information API (`navigator.connection`, `saveData`, `effectiveType`) is Chromium-only ("limited availability" per MDN [V 2026-11-06]; Safari and Firefox do not implement it [M]). So on iPhones we **cannot detect cellular**. Design for that: always show the size, the plain text "Use Wi-Fi", and a confirm button; on Chromium use `connection.saveData` / `type === 'cellular'` to show a stronger warning. Offer "Download only when I confirm" instead of any automatic download. Never download in the background without a tap.

### C.5 Settings page: "Download for offline"

Elements (all plain buttons/progress, no hidden gestures):
- Heading "Offline word check" with one-sentence benefit ("Check your spoken words with no internet. Your voice stays on this device.").
- Status line (live region): Not downloaded / Downloading 37% (92 of 249 MB) / Ready, using 249 MB / Needs re-download.
- Primary button: "Download (249 MB, Wi-Fi recommended)". While running: "Pause", "Cancel". After: "Remove download" (confirm dialog, shows freed size).
- Storage panel: `navigator.storage.estimate()` usage by this app vs this download, with "Persistent storage: granted / not granted" and what that means in plain words.
- Choice of quality tier when the device allows it (Small 77 MB / Better 190-250 MB); device-capability probe (memory, SIMD) disables tiers that would crash, with a reason shown.
- iPhone not installed: replace the button with "Add TCTrainer to your Home Screen first, otherwise iOS may delete this download after a week" and steps.
- Privacy note: "Nothing is uploaded. The files come from Hugging Face / jsDelivr once."

### C.6 Progress, resilience, updates

- Progress: bytes done / total, speed, time left (smoothed), per-file name hidden behind "Details". Survive app switch/lock: on iOS the page is suspended in the background, so say "Keep this screen open", use the Screen Wake Lock API where available [M, iOS 16.4+], and rely on the journal to resume. Background Fetch API is not on Safari [M].
- Versioning: manifest carries `modelVersion` and `runtimeVersion`; the app checks a tiny `/asr/manifest.json` (served by us, a few hundred bytes) at most once a day while online; if newer, show "Update available (X MB)" and never auto-update.
- Integrity on each launch: cheap check (all files present, sizes match, manifest `installed`), full hash only in "Verify download" in Settings.
- **Eviction handling**: if files vanished (iOS cleanup, user cleared data), the status becomes "Needs re-download", the word check falls back to Web Speech if online or to **tone-only practice with a clear message** if offline; one tap re-downloads (resume works if partial files remain). Request `persist()` again. Log a local diagnostic ("storage evicted") for the owner's diagnostics page.
- Service worker: `sw.ts` must serve `/__asr/*` from `tct-asr-v1`, never precache model files, and not purge `tct-asr-v1` on app updates (the existing workbox cleanup must whitelist it). The existing Range-handling for cached audio can be reused.

### C.7 Accessibility of the flow

- Status and progress in an `aria-live="polite"` region plus a native `<progress>` with text value; do not rely on colour; announce completion and errors.
- Large (>=44 px) controls; plain language, grade-6 reading level; sizes in MB with context ("about as big as 60 photos" optional).
- Works with VoiceOver and Dynamic Type; no time-limited prompts; dialogs trap focus and return it.
- Explain failure with a next step ("Not enough space: free 120 MB or choose the smaller download").
- Do not auto-start; the whole flow must be operable without drag, hover or long-press.

---

## D) How each engine's output feeds the 60% word part of the score

Current contract: `HeardSegment { alternatives: string[]; final?: boolean }` (`speechMatch.ts`); no confidences, timestamps or n-best flow into scoring today (Web Speech provides a confidence per alternative only).

### D.1 What each engine can supply

| Engine | Transcript | Per-token confidence | Timestamps | N-best | Notes |
|---|---|---|---|---|---|
| Web Speech (today) | yes | one confidence per alternative (often 0 or constant on Safari [M]) | no | yes, up to maxAlternatives | already integrated |
| Whisper via transformers.js | yes | not exposed by the default pipeline [M]; obtainable with custom `generate` returning scores or by a teacher-forced forward pass (see below) | chunk and word level (`return_timestamps`), coarse, 100-300 ms error [M] | possible with beam search `num_return_sequences` [M], slow | Hallucination on silence; no `no_speech_prob` in the default pipeline [M] |
| Whisper via whisper.cpp | yes | **yes, per-token probability in the C API** [M] | token timestamps option [M] | beam search candidates [M] | needs custom WASM glue to expose them |
| SenseVoice / Paraformer (sherpa-onnx) | yes (plus language/emotion/event tags to strip) | not provided in the JS result object [M] | token timestamps available [M] | none | CTC-style models make "confidence" hard; no LM repair is a plus for honesty |
| Azure Pronunciation Assessment | yes | NBest `Confidence` + word/syllable/phoneme `AccuracyScore` [V doc] | offsets/durations per word, syllable, phoneme [V doc] | NBest [V] | needs network + consent; tone not documented |

### D.2 Three ways to compute the word score

1. **Transcript match with merger folding (works with every engine; recommended baseline).** Convert target and heard text to toneless pinyin syllables (reuse `charSounds.json` and extend it), fold Taiwan mergers on both sides (zh/z, ch/c, sh/s, -eng/-en, -ing/-in, n/l, plus others the owner lists) so merged pairs compare equal, align syllable sequences with edit distance, and give partial credit per syllable: full credit when initial+final match after folding, a configured fraction (suggest 0.5, owner's call) when only the final or only the initial matches. Compare **toneless**, because the ASR already embeds tone in character choice and the 40% tone part is judged by F0; otherwise a tone error is punished twice. Word score = credited syllables / target syllables, with a small insertion penalty. N-best: take the best-matching alternative (as the app does today).
2. **Token confidences (Whisper.cpp, Azure).** Multiply or blend the alignment credit with token probability: low probability on a correctly transcribed token suggests an unclear pronunciation. Unvalidated; Whisper's LM prior inflates probabilities for plausible words, so use only as a minor modifier (for example +/- 10% of the word score) after the spike shows it separates good/bad takes.
3. **Target-conditioned scoring ("forced" log-likelihood).** For Whisper, run the decoder with the target text teacher-forced and read the per-token log-probabilities of the target characters. This gives partial credit per character without requiring the free-form transcript to match. Cost: custom decoder forward pass (est. 2-3 days), and it is exactly the "bias toward the target" mode that makes mispronunciations pass. Real forced alignment (CTC) with a Mandarin model would give timestamps but no small browser-ready aligner was found (earlier note).

### D.3 What no engine can tell us

- Whether the **tone** was right (Whisper/SenseVoice repair it; only Azure might score it, undocumented). That stays with the F0 pipeline.
- Which of a merged pair the learner actually produced (irrelevant under the always-correct rule, so folding loses nothing).
- Syllable boundaries precise enough to cut audio for F0 (word timestamps are coarse; keep `tones/segment.ts`, optionally use ASR times as a prior).
- Reliable "how confident was the engine" for learner speech: confidence is calibrated on native speech.
- Mainland-trained models (SenseVoice, Paraformer) may prefer mainland vocabulary or er-hua; folding Simplified/Traditional is already done, vocabulary variants (e.g. 垃圾 la-ji vs le-se) need the Taiwan-variant list in `charSounds.json` or the lesson's accepted alternatives.

---

## E) Updated recommendation and phased plan

### E.1 Recommendation

1. Keep Web Speech as the default engine; add an **AsrEngine abstraction** now (the calculator agent can already consume `HeardSegment`-plus-optional-fields: `{alternatives, confidences?, tokens?, times?}`).
2. Offline engine decision after the spike, ranked by my current expectation: (a) **SenseVoice-Small int8 via sherpa-onnx** if it passes the memory test on an A12/A13 phone (best Mandarin accuracy under the cap, fast, a single 249 MB download), else (b) **whisper.cpp or transformers.js Whisper-small**, preferably a Taiwan fine-tune if its licence allows (Traditional, Taiwan accent), with whisper.cpp small q5_1 (190 MB) as the size-friendly variant, else (c) **Whisper base int8 (92 MB total)** as the "lite offline" tier with a clear "less accurate" label and tone analysis carrying more of the experience.
3. Offer two tiers where possible: "Lite" (base, ~92 MB) for A12/A13 and tight storage; "Better" (~190-250 MB) for newer phones. The capability probe picks the default.
4. Hosted/consent-based engines (Groq, OpenAI, Workers AI) remain optional later phases and are not needed for the owner's offline priority; none is $0 beyond free tiers (see the earlier note).

### E.2 Phase 0 spike (entirely free, throwaway page, no app changes)

- **What**: a standalone static page in a separate throwaway repo or folder (not the TCTrainer repo): host on GitHub Pages or Cloudflare Pages free plan for HTTPS on the phone. Limits to respect: GitHub Pages 100 MB per file; Cloudflare Pages 25 MiB per file. So the page loads **models directly from Hugging Face** (CORS, pinned commit) and the runtime from jsDelivr; it hosts only its own small JS.
- **Engines on the page**: transformers.js Whisper base/small (int8, CPU/WASM; optional WebGPU toggle), the Taiwan Whisper-small fine-tune (after a one-off local ONNX int8 conversion, hosted on HF under the owner's free account if licence permits), whisper.cpp wasm tiny/base/small q5_1, and the sherpa-onnx SenseVoice int8 WASM build (the prebuilt files from the k2-fsa Space; model streamed from HF).
- **Inputs**: (1) the app's own native-speaker lesson audio with known transcripts (free, available now: `app/public/audio`); (2) later, the owner's correct / wrong-tone / learner-error recordings (Q9); (3) optional Common Voice zh-TW clips (CC0).
- **Outputs per run** (printed as one copyable JSON and a screenshot-friendly table): transcript, CER against the target (script-folded and toneless), model load time, first-inference and median-of-5 latency, `transferSize` of each downloaded file, JS heap where available (Chromium `performance.measureUserAgentSpecificMemory` needs isolation; on iPhone just record survive/crash over 10 consecutive runs), `crossOriginIsolated`, `navigator.gpu`, `navigator.storage.estimate()` before/after, `persist()` result, whether the cache survived killing the app and a day later.
- **Phone protocol (owner, ~45 min)**: open the page installed to the Home Screen on the oldest and newest iPhone, run each engine on 10 clips, send screenshots.
- **Go/no-go thresholds (proposed)**: median latency <= 3 s on the oldest target phone, no memory kill in 10 runs, CER on correct native lines <= 15% (after folding), and at least a visible score difference between correct and wrong-tone takes in the combined score (tone part from F0).
- **Effort**: 1.5-2 agent-days to build the page and the converted model; 45 minutes of owner time; **cost $0**.

### E.3 Build phases (after a go)

| Phase | Content | Effort (agent-days, [E]) |
|---|---|---|
| 1 | `AsrEngine` interface, engine selection in `voice.ts`/`wordCheck.ts`, Settings engine pref, feed richer result fields to the calculator | 2-3 |
| 2 | Offline download manager: manifest, chunked Range download to OPFS/IDB, hashing, journal/resume, persist(), eviction detection, SW route `/__asr/*`, Settings "Download for offline" page, install-first gate, accessibility, tests with a mocked HF server | 5-7 |
| 3 | Chosen engine in a Web Worker (init/release lifecycle, 16 kHz mono decode of the recorded clip, hallucination guards, Traditional/Simplified folding), capability probe + tiers | 4-6 |
| 4 | Merger-folding toneless pinyin matcher and partial-credit word scorer wired into the calculator; unit tests with the owner's list | 2-3 |
| 5 | Hardening: low-storage, interrupted-download tests, real-device matrix, docs, owner proof-reading of the Settings copy | 3-4 |

Total about 16-23 agent-days after Phase 0, excluding owner device-testing time.

---

## F) Azure Pronunciation Assessment: free-tier verdict

Facts (Microsoft Learn pages fetched 2026-11-06 [V]):
- Pricing: pronunciation assessment "costs the same as speech to text" at Standard/commitment tier; prosody is an extra-charge add-on and is en-US only.
- Azure Speech **F0 free tier: "5 audio hours free per month" for speech to text** (Azure pricing page [V 2026-11-06]).
- Locale: zh-TW (Taiwanese Mandarin, Traditional) is a supported **speech-to-text** locale [V]. The per-locale pronunciation-assessment table did not appear in the fetched text, so I **could not confirm zh-TW specifically for pronunciation assessment**. The docs do confirm that **zh-CN** supports phoneme output in SAPI format [V] (so zh-CN assessment exists; zh-TW is plausible but unverified).
- Tone errors: the docs describe Accuracy, Fluency, Completeness, Miscue (all in the base price), and prosody/content only for en-US. **Nothing in the docs says Mandarin tone errors are scored** [V]; the "Monotone" error type is utterance-level intonation, not lexical tone. A search found only that Mandarin phonemes are shown per character, and user reports that a mistake lowers all phoneme scores rather than isolating one [S].

Verdict, plainly:
- **At $0: only possibly.** Whether the F0 5 hours/month also covers pronunciation-assessment requests is not stated explicitly; the "same price as STT" wording suggests it, but I could not verify it. Even if it does, 5 hours is about 3,600 five-second clips per month for the whole app (5 h = 18,000 s; at 5 s per clip) [arithmetic]. An Azure account normally requires a payment card at sign-up and F0 overage is blocked rather than billed [M], so $0 is possible but needs the owner's account and care.
- **Whether it scores tones for zh-TW: unknown and undocumented.** It can be tested for free **only after** creating the F0 resource: record 20 correct and 20 deliberately wrong-tone takes, upload via the Foundry portal tool (no code; this uses the same free quota) and see if the syllable/phoneme accuracy scores drop on tone-wrong takes.
- Also: closed vendor, audio leaves the device (needs the consent switch), network required, so it does not serve the offline priority. I recommend putting it **after** the on-device spike, as a half-day optional probe, not as part of the main plan.

---

## G) Open risks

1. **No iPhone data.** Latency and memory for every on-device option are estimates; small and SenseVoice may crash A12/A13 phones. Mitigate with the capability probe, tiers, Worker + `release()`.
2. **Accuracy on learners is unmeasured.** Published CERs are native, mostly mainland read speech. Taiwan-accent evidence exists only for fine-tunes (in-domain) and Breeze (too large). Spike on the owner's recordings.
3. **Whisper repairs mispronunciation** and SenseVoice may too: the word score will pass tone-wrong speech, which is fine only because the 40% tone part is F0-based and the matcher compares toneless.
4. **Storage eviction** in Safari tabs (7-day cap) and under pressure even in PWAs without `persist()`. Mitigate with the install-first gate, persist(), integrity check, one-tap re-download.
5. **Third-party hosting**: Hugging Face anonymous download limits, URL changes, outages [unverified]. Pin commit hashes and verify SHA-256; consider mirroring to GitHub Releases (2 GB file limit, free) as a second source, subject to model licences.
6. **Licences**: SenseVoice/Paraformer FunASR model licence and each Whisper fine-tune card must be read before redistribution or mirroring [unverified].
7. **WASM runtime hosting**: the 25 MiB per-file Workers static-assets limit [M] rules out self-hosting the JSEP build; pinned CDN or CPU-only.
8. **CLAUDE.md dependency rule**: needs the owner's yes for either a workspace package or the CDN-cache approach in B.5.
9. **Hallucinations** (Whisper on silence/noise): rely on the app's VAD to send only voiced audio and reject empty/looping output. SenseVoice may emit event/language tags to strip.
10. **iOS audio-session conflicts** between playback and recording remain, independent of the engine.
11. **Legal/children**: all learners 13+; the on-device path sends nothing; any hosted or Azure path requires the consent switch and a privacy page (not legal advice).
12. Numbers from search-result summaries [S] (FLEURS CERs, Qwen3-ASR CER, fine-tune CERs) were not checked against the primary papers/model cards; confirm before quoting externally. One search hit (Whisper tiny/base CER of 337% / 142% on FLEURS) is clearly a different language or broken metric and was discarded.

---

## Sources (fetched or searched 2026-11-06)

- Hugging Face file listings: https://huggingface.co/onnx-community/whisper-tiny/tree/main/onnx , .../whisper-base/tree/main/onnx , .../whisper-small/tree/main/onnx ; https://huggingface.co/ggerganov/whisper.cpp/tree/main ; https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/tree/main
- npm registry JSON: https://registry.npmjs.org/@huggingface/transformers/latest , https://registry.npmjs.org/onnxruntime-web/latest ; jsDelivr file lists: https://data.jsdelivr.com/v1/packages/npm/onnxruntime-web@1.31.1?structure=flat , https://data.jsdelivr.com/v1/packages/npm/@huggingface/transformers@4.3.2?structure=flat
- sherpa-onnx WASM Spaces: https://huggingface.co/spaces/k2-fsa/web-assembly-vad-asr-sherpa-onnx-zh-en-ja-ko-cantonese-sense-voice/tree/main , https://huggingface.co/spaces/k2-fsa/web-assembly-asr-sherpa-onnx-en ; Qwen3-ASR sherpa page https://k2-fsa.github.io/sherpa/onnx/qwen3-asr/pretrained.html
- SenseVoice: https://huggingface.co/FunAudioLLM/SenseVoiceSmall ; FunASR benchmark https://modelscope.github.io/FunASR/benchmark.html ; Breeze-ASR-25 https://huggingface.co/MediaTek-Research/Breeze-ASR-25
- WebKit: https://webkit.org/blog/14403/updates-to-storage-policy/ ; https://webkit.org/tracking-prevention/
- MDN Network Information API: https://developer.mozilla.org/en-US/docs/Web/API/Network_Information_API
- Azure: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-pronunciation-assessment ; https://learn.microsoft.com/en-us/azure/ai-services/speech-service/pronunciation-assessment-tool ; https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/ ; https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support
- Search-summary sources [S]: Whisper FLEURS Mandarin CERs (arXiv 2305.12606 / 2409.11889 results page), whispernotes.app Qwen3-ASR vs Whisper, Hugging Face zh-TW Whisper-small model cards, whisper.cpp wasm README via offlinetts.com, transformers.js iOS issues (bugs.webkit.org 302711 and HF threads).
