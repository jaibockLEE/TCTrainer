# TCTrainer: Platform and Hosting Decision (researched Oct 2026)

**Bottom line:** Build a **PWA** (Vite plus React or Svelte, TypeScript). Host the static app free on **Cloudflare Pages**. Use **Firebase Spark** (Auth plus Firestore) for accounts and synced spaced-repetition (SRS) progress. Generate the audio once with **Azure neural TTS (zh-TW)** and serve it as static files. Do tone feedback **in the browser with pitch tracking**, not speech recognition. Use **Hanzi Writer** for stroke order. Expected cost: **$0/month and $0 one-time**. A custom domain (~$10/yr) is optional. Only pay for app stores if a real need shows up later.

---

## 1. Native vs PWA vs cross-platform

| | Native (Swift/Kotlin) | Expo / Flutter / Capacitor | PWA |
|---|---|---|---|
| Store cost | $99/yr Apple + $25 Google | same | $0 |
| Codebases | 2 | 1 | 1 |
| Release friction | App Review per release; TestFlight builds expire after 90 days, and external testers need a beta review ([TestFlight guide](https://techconcepts.org/blog/testflight-guide)) | same | deploy = `git push` |
| Google Play gotcha | New personal accounts must run a **closed test with 12 testers for 14 consecutive days** before production ([details](https://www.testerscommunity.com/guides/how-many-testers-do-you-need-google-play)) | same | n/a |
| Speech recognition on iOS | yes | yes (native plugin) | **no** in home-screen mode |

**What PWAs can do on iOS in 2026** ([firt.dev iOS PWA notes](https://firt.dev/notes/pwa-ios/)):
- **Microphone:** `getUserMedia` since iOS 13, `MediaRecorder` since 14.5. Record-and-compare works.
- **speechSynthesis:** supported, but which zh-TW voices exist depends on the device. Pre-generated audio is more reliable.
- **SpeechRecognition:** works in the Safari tab (14.5+), but is **not available in home-screen web apps** ([WebKit bug 225298](https://bugs.webkit.org/show_bug.cgi?id=225298), [Apple forum](https://developer.apple.com/forums/thread/748048)). Don't design around it.
- **Web Push:** supported since 16.4, **only for installed PWAs**, after a user gesture.
- **Install:** manual through the Share menu. iOS 26 made it a few taps longer ([monterail](https://monterail.com/blog/pwa-for-apple-ios)). You can walk students through it in class.
- **Offline storage:** IndexedDB plus `navigator.storage.persist()` (iOS 15.2+). Safari may clear data for sites that aren't installed, which doesn't matter because progress syncs to the server.

**Recommendation: PWA.** Every planned feature works without speech recognition, so the store fees, review delays and the 12-tester rule buy nothing. If iOS speech recognition or store presence becomes essential later, wrap the same codebase with **Capacitor** (and add a native speech plugin) instead of rewriting.

## 2. Hosting and backend

| Option | Free tier (verified 2026) | Gotchas |
|---|---|---|
| **Cloudflare Pages** (static) | Unlimited static requests and bandwidth | Free plan is generous and commercial use is allowed |
| **Cloudflare Workers + D1** | 100k requests/day, **10 ms CPU/request**; D1: 5M rows read/day, 100k written/day, 500 MB per DB, 5 GB total ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)) | Since 1 Sep 2026, queries **fail** once you exceed the daily limit ([changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)). **You build auth yourself** (e.g. Better Auth). Password hashing can exceed 10 ms of CPU. |
| **Firebase Spark** | Auth (Google, email link, email/password) with no time limit; Firestore 50k reads and 20k writes/day, 1 GiB ([overview](https://www.verdent.ai/guides/devtools/firebase-pricing)) | Hard stop at quota, so no surprise bills. Built-in offline cache and sync. Cloud Storage needs the paid Blaze plan, so keep recordings on the device. |
| **Supabase Free** | 2 projects, 500 MB Postgres, 50k MAU, 5 GB egress | **Pauses after 7 days without activity** ([details](https://automationatlas.io/answers/supabase-free-tier-limits-2026/)), which would hit over school holidays and then needs a manual unpause. The built-in email is rate-limited, so magic links need your own SMTP. |
| **Vercel Hobby** | Generous | **Non-commercial use only** ([comparison](https://flaviocopes.com/hosting-free-tiers.md)). A language school is commercial. |
| **Netlify Free** | 300 credits/month | Each production deploy costs 15 credits. If one project goes over, every project on the account pauses. |
| **GitHub Pages** | Static only | Fine for the front end, but there is no backend |
| **Turso** | 5 GB, 500M reads/month ([pricing](https://turso.tech/pricing.md)) | Still needs a compute layer and your own auth |
| **PocketBase on Oracle Always Free** | ARM VM, now **2 OCPU/12 GB** (halved June 2026) | Oracle reclaims idle VMs and changed the limits without notice ([report](https://braindetox.kr/en/posts/oracle_always_free_tier_reduced_2026.html)). You'd also be maintaining an OS. |
| **PocketBase on fly.io** | **No free tier** for new accounts (trial only); ~$2/month for the smallest VM ([summary](https://flaviocopes.com/hosting-free-tiers.md)) | Paid, and you run your own backups |

**Choice: Firebase Spark** for auth and progress. It is the only option that is free, never pauses, includes auth, and has offline sync built in. All of that matters most for a solo maintainer. To stay well inside the read quota, store **one Firestore doc per user per book** holding a map of `cardId -> {due, interval, ease, reps}`. 220 cards come to roughly 15 KB, under the 1 MB doc limit, so a study session costs 1 read plus a few batched writes. 100 users would then use under 2% of the daily quota.

- **Runner-up:** Cloudflare Workers + D1 + Better Auth. Pick this if you want SQL, reporting on student progress, and no vendor lock-in. It takes more setup.
- **Avoid:** Supabase Free, unless you're willing to babysit it during breaks or pay $25/month for Pro.

**Auth:** offer **Google sign-in** (one tap, no email infrastructure) plus **email-link (passwordless) sign-in** for students without Google. Gate sign-up with a **class invite code**: a Firestore `classes/{code}` doc, checked by security rules or on first login. That also gives you class grouping for free.

## 3. Zero-dev baseline: existing apps

- **Anki:** free on desktop, AnkiDroid and AnkiWeb; **AnkiMobile costs $24.99 one-time** ([source](https://mandarinmosaic.com/blog/is-anki-free)). You could import the CSV as a shared deck today with audio and SRS. Weaknesses: no handwriting, no tone feedback, intimidating UX, and the teacher can't see student progress.
- **Skritter:** best-in-class handwriting and SRS, Traditional supported, about **$15/month or $100/year per student** ([source](https://studycli.org/what-is-skritter)). Too expensive for a class.
- **Pleco:** free dictionary; the flashcard add-on is paid (about $10, unverified) and supports list import ([manual](https://iphone.pleco.com/manual/30200/flashtut.html)). It has no handwriting drill or tone feedback.

**What the custom app must beat:** "Anki deck plus CSV." The things that justify building it are a zero-install link, book and chapter navigation, combined stroke-order and tone practice, Taiwan-specific content, and teacher visibility. **Do the Anki export anyway as phase 0.** It takes an hour and gives students something to use immediately.

## 4. Stack and roadmap

**Stack:**
- **Front end:** Vite + React (or Svelte) + TypeScript, with `vite-plugin-pwa` (manifest and service worker).
- **SRS:** `ts-fsrs` (FSRS algorithm), stored locally in IndexedDB and synced to Firestore.
- **Content:** book CSVs compiled to JSON at build time and stored in the repo (no database needed for content).
- **Audio:** Azure neural TTS zh-TW voices, with 0.5M characters/month free ([pricing](https://azure.microsoft.com/pricing/details/cognitive-services/speech-services)). One book is about 2k characters. Generated once by script, saved as MP3/Opus in `/public`, served by Cloudflare.
- **Stroke order:** [Hanzi Writer](https://hanziwriter.org) (open source, about 10 KB gzipped, Traditional supported, quiz mode). Its data comes from Make Me a Hanzi, whose stroke order follows the mainland standard. Some characters differ from Taiwan MOE order, so check your word list and override where needed.
- **Tone feedback:** `getUserMedia` + Web Audio, with YIN pitch tracking via [pitchfinder](https://github.com/peterkhayes/pitchfinder). Plot the student's F0 contour over the reference contour, then add a simple rule-based tone classifier. Everything runs on the device, costs nothing and works on iOS.
- **Hosting and CI:** Cloudflare Pages, deployed from GitHub.

**Phases:**
0. **(1 day)** CSV to Anki deck with TTS audio. Students start right away.
1. **MVP (2–4 weekends):** PWA with book/chapter picker, flashcards, FSRS stored locally, audio playback, installable and offline.
2. **Accounts and sync (1–2 weekends):** Firebase Auth (Google + email link + invite code), Firestore progress doc, merge rules for multiple devices.
3. **Handwriting (1–2 weekends):** Hanzi Writer animation and quiz, with stroke results feeding the SRS.
4. **Pronunciation (2–4 weekends):** record and play back alongside the native audio, then the pitch-contour overlay, then automatic tone scoring.
5. **Nice-to-have:** teacher dashboard (class progress), study-reminder Web Push, more books, and an optional Capacitor store build.

**Costs:** $0/month at 100 concurrent and a few hundred total users. One-time: $0, plus an optional domain (~$10–15/yr). Only if you ever go to the stores: Apple $99/yr and Google $25 once. Main risk: a free tier changes. Mitigate it by keeping progress portable (export JSON) and the front end host-agnostic.
