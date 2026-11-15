# User guides (narrated videos + PDFs)

`npm run guides` regenerates every user guide from scripts, by driving the **real app** in headless Chrome:

| Output (all in `app/public/help/`) | What |
| --- | --- |
| `<id>.mp4` | screen recording, 540 px wide, 20 fps, H.264 + AAC mono 72 kbps, faststart: **a calm synthetic voice reads each step**, with big captions and a red ring on every tap burned in |
| `<id>.vtt` | the same captions as WebVTT, cue times taken from the real audio (the guide page attaches it as a `<track kind="captions" default>`) |
| `<id>-poster.jpg` | poster frame for the `<video>` |
| `pdf/<id>.pdf`, `pdf/learner-guide.pdf`, `pdf/teacher-guide.pdf` | printable guides (A4, 15 pt+ type, numbered steps, screenshots with alt text, tagged PDF) |
| `guides.json` | the manifest the in-app Help page reads (title, audience, steps, file paths). No timestamps, so reruns of unchanged content write identical text |

## Where the media lives (not in the repository)

Only `app/public/help/guides.json` is committed. The mp4/vtt/jpg/pdf output is **ignored by the repository** (`.gitignore`:
`app/public/help/*` except the manifest), so each regeneration (about 10 MB) never bloats it. It is published as the assets of the
GitHub release tagged **`guides-latest`**, and the CI `deploy` job downloads those assets into `app/dist/help` just before
`wrangler deploy` (non-fatal: with no release or missing files the job prints a `::notice::` and deploys anyway; the Help page then
shows the written steps and a note instead of the video).

```
npm run guides:publish                   # upload app/public/help to the release (replaces it in place)
npm run guides:publish -- --generate     # run the generator first
npm run guides:publish -- --dry-run      # list what would be uploaded / deleted
```

`guides/publish.mjs` uses the **jaibockLEE** account whatever gh's active account is (`GH_TOKEN` from
`gh auth token --user jaibockLEE`; it stops with a clear message if that account is not logged in), creates the release if it does not
exist (tag `guides-latest` on `main`, not marked "latest"), uploads every file listed in `guides.json` with `--clobber`, and
**deletes every release asset that is no longer in the manifest**, so old versions never pile up. Release asset names are flat:
`pdf/x.pdf` is stored as `pdf--x.pdf` (the deploy job moves it back). The e2e `help` suite does not need the media: it serves tiny
placeholders from `e2e/fixtures/help/` (committed, a few KB) for every `/help/*` media URL and checks the page, not the files.

Everything under `help/` is deliberately **not** in the service-worker precache (`globIgnores: ['help/**']` in `app/vite.config.ts`),
so installing or updating the app never downloads it.

## Run it

```
npm run check            # builds app/dist (the generator needs it; it builds nothing itself)
npm run guides           # all guides, narrated, about 15 minutes
npm run guides -- --only=first-lesson,sign-in   # some guides (their PDFs; the two booklets need every guide's screenshots to exist)
npm run guides -- --no-video                    # screenshots + PDFs + manifest only (about 3 minutes)
npm run guides -- --no-tts                      # silent videos (fixed reading time per caption), no speech engine needed
```

Needs: `npm ci --prefix e2e` (puppeteer and Chromium live there, not in the root or app `package.json`), and ffmpeg
(`FFMPEG` env var, else `.work/lessonmode/ffmpeg.exe` in this checkout or the main checkout, else `ffmpeg` on PATH; the run stops
with a clear message if none is found). It is **not** part of `npm run check`, `npm run gate` or CI.

Runtime: each guide is played twice (once for the screenshots, once recording). Recorded guides take 1.5-3 minutes each, the
illustrated install guide 15 seconds. Intermediate files go to `guides/.work/` (ignored, safe to delete).

After regenerating: `npm run build --prefix app`, `cd e2e && node smoke.mjs --only=help`, commit `guides.json` if it changed (and
any code), then `npm run guides:publish`.

## Narration (text-to-speech)

* Free, local, neural voices: **Kokoro** (default; Apache-2.0 model, via `kokoro-onnx`) or **Piper** (`piper-tts`). Choose in
  [`tts.config.json`](tts.config.json) (`engine`, `voice`, `speed`, pause lengths, the pronunciation map) or with the env vars
  `TTS_ENGINE`, `TTS_VOICE`, `TTS_SPEED`. Listening samples and licences: `research/tts-samples/`. Changing the voice is a config
  change plus `npm run guides` and `npm run guides:publish`.
* The **script is each step's caption** (or the step's optional `say: '...'`). `speakable()` in `lib/tts.mjs` applies the pronunciation
  map ("PDF" becomes "P D F", "tctrainer.app" becomes "T C Trainer dot app", "iPhone" becomes "eye phone", ...). Add entries to the map
  when the voice stumbles; the captions stay as written.
* Each sentence is synthesized to a WAV first and its **duration is measured**; the recording holds the screen until the sentence has
  been spoken plus a short pause (`pauseAfterSeconds`), so there are no fixed reading sleeps. A step's `hold` is ignored when narrated.
  The clips are mixed at their real start times, loudness-normalised and encoded as mono AAC. The VTT cues start with the caption and
  end when the sentence ends. Clips are cached by (engine, voice, speed, text) in `guides/.work/tts-cache`.
* The Python venv and the models live in the ignored `.work/tts/` (the main checkout's, shared with worktrees; `TCT_TTS_DIR`
  overrides), created and downloaded on first run: `pip install kokoro-onnx` / `piper-tts` (wheels exist for Python 3.14), models
  checked against the SHA-256 sums in `tts/models.json`. Offline or a bad checksum gives a clear error that names `--no-tts`.
* The wording of all captions is AI-written and **has not been proofread** by the owner; the voice reads it exactly.

## Languages (English and Mandarin as used in Taiwan)

`npm run guides -- --lang=zh-TW` makes the Chinese set: the app is recorded with its interface in 繁體中文 (settings `uiLang`), and
the output goes to `app/public/help/zh-TW/` (media, `pdf/`) with its own manifest `app/public/help/guides.zh-TW.json` (committed,
like `guides.json`). The Help page has an English | 中文 switch; Chinese falls back to English when the Chinese manifest is missing.

* Text: each storyboard has `zh: { title, summary }` and every step `zh: { caption, detail? }`; a tap/highlight found by visible
  text carries `zh: '<Chinese label>'` when the app shows that label in Chinese (`lib/lang.mjs` `localize` throws if any Chinese
  text is missing). Labels the app has not translated yet stay English and are quoted 「like this」 in the Chinese captions.
* Generator words (step label, PDF texts, booklet titles, audiences): `TEXT` in `lib/lang.mjs`.
* Narration: `languages["zh-TW"]` in `tts.config.json` (Kokoro Mandarin voice `zf_xiaoxiao`, `kokoroLang: "cmn"`; Chinese is turned into tone-marked phonemes with misaki[zh], English words in a sentence with the English phonemizer, see `tts/synth.py`). Kokoro has no
  Taiwan-accented voice; listen before publishing.
* Publishing: `npm run guides:publish` uploads the files of every generated language (asset names flatten folders with `--`,
  e.g. `zh-TW--pdf--tools.pdf`; `scripts/ship.mjs` and the CI deploy job turn every `--` back into a folder).
* Regenerating only screenshots/PDFs (`--no-video`) keeps the video entries of a language only when its mp4 files are present
  locally: download the release first (`gh release download guides-latest` into a temporary folder, then move `a--b` to `a/b`).
* All Chinese copy is AI-written and has not been proofread by the owner.

## How it works

* `generate.mjs` starts the e2e static server (`e2e/lib/server.mjs`) on `app/dist`, launches Chrome, runs each storyboard, then writes the manifest and PDFs.
* The backend is the e2e fake (`installFake` in `e2e/lib/board.mjs`): sign-in code `123456`, a demo class group "Class 3B" with join code `ABCD2345`, admin tools, etc. Names are obvious demo names (Calm Panda, Sunny Learner); the only email is `maria.demo@example.com`.
* `lib/stage.mjs`: a 390x844 phone page at device scale 2, light theme, no URL bar. The helper API `h` taps with a red dot then an expanding ring, types with visible keystrokes, scrolls targets into view, and finds things **by visible text or role** (`{ text: 'Settings', sel: 'nav.tabs button', exact: true }`) rather than brittle selectors. `h.settingsTo('Your data')` jumps (unrecorded) to a Settings page, because Settings is a list of pages. All waits are condition waits.
* `lib/overlay.mjs`: the in-page caption (28 px, white on dark, at the bottom above the tab bar, or at the top for lessons, whose buttons are at the bottom) and the tap ring.
* `lib/tts.mjs` + `tts/synth.py`: speech synthesis, cache and audio mixing (see Narration). `lib/assets.mjs`: which files `guides.json` points at and their release asset names. `publish.mjs`: the release upload.
* `lib/recorder.mjs`: CDP screencast frames with real timestamps are encoded by ffmpeg. `h.skip(fn)` runs something unrecorded (a jump cut), e.g. playing the rest of a lesson.
* `lib/seed.mjs`: deterministic progress (streak, due and weak words, finished lessons) written into IndexedDB, relative to today.
* `lib/mockups.mjs`: the "Install on your iPhone or Android" pictures. They are drawn in HTML/CSS and labelled ILLUSTRATION, never presented as real Safari/Chrome screenshots. `h.showCard(html)` does the same for a drawing inside a video (silent switch, new address).
* `lib/pdf.mjs`: HTML + print CSS rendered with `page.pdf({ tagged: true, outline: true })`; the footer shows https://tctrainer.app. A QR code is deliberately not used.

## The Help page in the app

Help is a list (the two booklets first, as PDF rows, then one row per guide with who it is for, its length and a "Video" or "PDF" hint).
A row opens that guide's own page: title, video (native controls, captions on by default, no autoplay, `preload="none"`, poster),
Download PDF, the numbered steps and Next guide. `components/HelpView.tsx`; App keeps which guide is open and a browser-history entry for
it (`useSettingsHistory` with the `tctHelpGuide` key), like the Settings pages, so the phone's Back returns to the list.

## Who sees which guide

Every guide and both booklets carry `for: 'everyone' | 'teachers'` in `guides.json` (set by the storyboard; the booklets in `COMBINED`
in `lib/manifest.mjs`). The app (`HelpView`, `TeachersView`) lists `teachers` items only for **teachers**: signed-in accounts whose role
is `admin` or `super` (`app/src/lib/useIsTeacher.ts`; loading, signed out and expired all count as not a teacher). The one
teacher-related guide for everyone is `request-teacher-access` ("How to ask for teacher access"); the For teachers page and the
Friends "How teacher access works" link open it for non-teachers. A guide that becomes hidden while open (session ended) falls
back to the list. **This is a UI-level separation only**: the PDFs and videos stay public static files under `/help` (and release
assets), so it hides links and rows, it does not protect the content from anyone who has the URL.

Changing only `for` or `audienceLabel` changes `guides.json`, not the recordings: no re-recording is needed. Regenerate with
`npm run guides -- --only=<id>` (the manifest always lists every guide; the other guides' video lengths are kept from the committed
`guides.json`, but their media must exist on disk when the manifest is written: download the release assets into `app/public/help`
first, e.g. `gh release download guides-latest --dir app/public/help --pattern '*.mp4' --pattern '*.vtt' --pattern '*-poster.jpg'`).
A `--no-video` run on a checkout without the media drops every video entry from the manifest: restore `guides.json` afterwards.

## Add or change a guide

Create `guides/storyboards/NN-name.mjs` (the number sets the order) with a default export:

```js
export default {
  id: 'my-guide',                 // file names and URL: letters, digits, dashes
  title: 'My guide',
  audience: 'learner',            // 'learner' | 'teacher' | 'both' (decides which booklet it joins)
  audienceLabel: 'For learners',  // optional: replaces the default label of the audience on the Help page and in the PDF
  for: 'everyone',                // 'everyone' | 'teachers': who the APP shows it to (required, see "Who sees which guide")
  summary: 'One plain sentence.',
  fake: { signedIn: false },      // options for installFake (leaderboard, signedIn, role: 'user' | 'admin' | 'super', focus, joined, ...)
  seed: (page) => seedLearner(page, { streak: 4, due: 12 }),   // optional starting data
  pos: 'bottom',                  // optional default caption position ('top' for lesson screens)
  steps: [
    {
      caption: 'Tap Settings.',              // big caption, the printed step text AND the narrator's script: plain words, short sentences
      say: 'Tap Settings.',                  // optional: what the voice reads instead of the caption
      detail: 'Optional extra help.',        // printed under the step and on the Help page (not narrated)
      shot: 'settings',                      // screenshot file name (taken BEFORE the tap, so it shows what to tap)
      tap: { text: 'Settings', sel: 'nav.tabs button', exact: true },   // outlined in the picture, dotted + ringed in the video
      action: async (h) => { /* typing, swiping, waiting: anything more */ },
      before: async (h) => { /* set the screen up first */ },
      highlight: '.xp-card',                 // outline something when there is nothing to tap
      hold: 5000,                            // only for --no-tts videos: keep the caption up longer (ms)
    },
  ],
}
```

Keep it under about 12 steps. For something a web page cannot show (Safari's own menus), set `mock: true`
and give each step `mock: '<name in lib/mockups.mjs>'`, which makes an illustrated, PDF/text-only guide.

## After the app UI changes

Rerun `npm run guides` (or `--only=` the affected guides), then `npm run guides:publish`. A step that cannot find its button fails with the step number and caption,
for example `sign-in step 4 ("Tap Send code."): not found within 40000ms`; fix the storyboard text or selector and rerun.
The pictures and videos always show the app as built in `app/dist`.

## Known limits

* Captions and narration are English only (owner decision). The wording is AI-written and has not been proofread.
* The microphone permission prompt and the phone's own silent switch cannot be shown by a web page: those steps use text and labelled drawings.
* The fake microphone in headless Chrome plays a beep, so the speaking guide's "result" shows the app's real "could not hear a clear voice" message rather than a tone score.
* Screenshots show the app on a Windows/Chrome renderer (fonts, emoji and the scrollbar-less look differ slightly from an iPhone).
