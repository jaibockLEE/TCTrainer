# User guides (videos + PDFs)

`npm run guides` regenerates every user guide from scripts, by driving the **real app** in headless Chrome:

| Output (all in `app/public/help/`) | What |
| --- | --- |
| `<id>.mp4` | silent screen recording, 540 px wide, 20 fps, H.264 + yuv420p + faststart, big captions and a red ring on every tap burned in |
| `<id>.vtt` | the same captions as a WebVTT file (the Help page attaches it as a `<track kind="captions" default>`) |
| `<id>-poster.jpg` | poster frame for the `<video>` |
| `pdf/<id>.pdf`, `pdf/learner-guide.pdf`, `pdf/teacher-guide.pdf` | printable guides (A4, 15 pt+ type, numbered steps, screenshots with alt text, tagged PDF) |
| `guides.json` | the manifest the in-app Help page reads (title, audience, steps, file paths). No timestamps, so reruns of unchanged content write identical text |

The files are committed. Everything under `help/` is deliberately **not** in the service-worker precache
(`globIgnores: ['help/**']` in `app/vite.config.ts`), so installing or updating the app never downloads them.

## Run it

```
npm run check            # builds app/dist (the generator needs it; it builds nothing itself)
npm run guides           # all guides, about 20-25 minutes
npm run guides -- --only=first-lesson,sign-in   # some guides (their PDFs; the two booklets need every guide's screenshots to exist)
npm run guides -- --no-video                    # screenshots + PDFs + manifest only (about 3 minutes)
```

Needs: `npm ci --prefix e2e` (puppeteer and Chromium live there, not in the root or app `package.json`), and ffmpeg
(`FFMPEG` env var, else `.work/lessonmode/ffmpeg.exe` in this checkout or the main checkout, else `ffmpeg` on PATH; the run stops
with a clear message if none is found). It is **not** part of `npm run check`, `npm run gate` or CI.

Runtime: each guide is played twice (once for the screenshots, once recording). Recorded guides take 2-4 minutes each, the
illustrated install guide 15 seconds, so a full run is roughly 20-25 minutes. Intermediate files go to `guides/.work/` (git-ignored, safe to delete).

After regenerating, run `npm run build --prefix app` and `cd e2e && node smoke.mjs --only=help` (the help suite checks the
manifest, captions tracks and that every file is served), then commit the changed files in `app/public/help/`.

## How it works

* `generate.mjs` starts the e2e static server (`e2e/lib/server.mjs`) on `app/dist`, launches Chrome, runs each storyboard, then writes the manifest and PDFs.
* The backend is the e2e fake (`installFake` in `e2e/lib/board.mjs`): sign-in code `123456`, a demo class group "Class 3B" with join code `ABCD2345`, admin tools, etc. Names are obvious demo names (Calm Panda, Sunny Learner); the only email is `maria.demo@example.com`.
* `lib/stage.mjs`: a 390x844 phone page at device scale 2, light theme, no URL bar. The helper API `h` taps with a red dot then an expanding ring, types with visible keystrokes, scrolls targets into view, and finds things **by visible text or role** (`{ text: 'Settings', sel: 'nav.tabs button', exact: true }`) rather than brittle selectors. All waits are condition waits.
* `lib/overlay.mjs`: the in-page caption (28 px, white on dark, at the bottom above the tab bar, or at the top for lessons, whose buttons are at the bottom) and the tap ring.
* `lib/recorder.mjs`: CDP screencast frames with real timestamps are encoded by ffmpeg. `h.skip(fn)` runs something unrecorded (a jump cut), e.g. playing the rest of a lesson.
* `lib/seed.mjs`: deterministic progress (streak, due and weak words, finished lessons) written into IndexedDB, relative to today.
* `lib/mockups.mjs`: the "Install on your iPhone or Android" pictures. They are drawn in HTML/CSS and labelled ILLUSTRATION, never presented as real Safari/Chrome screenshots. `h.showCard(html)` does the same for a drawing inside a video (silent switch, new address).
* `lib/pdf.mjs`: HTML + print CSS rendered with `page.pdf({ tagged: true, outline: true })`; the footer shows https://tctrainer.app. A QR code is deliberately not used.

## Add or change a guide

Create `guides/storyboards/NN-name.mjs` (the number sets the order) with a default export:

```js
export default {
  id: 'my-guide',                 // file names and URL: letters, digits, dashes
  title: 'My guide',
  audience: 'learner',            // 'learner' | 'teacher' | 'both' (decides which booklet it joins)
  summary: 'One plain sentence.',
  fake: { signedIn: false },      // options for installFake (leaderboard, signedIn, role: 'user' | 'admin' | 'super', focus, joined, ...)
  seed: (page) => seedLearner(page, { streak: 4, due: 12 }),   // optional starting data
  pos: 'bottom',                  // optional default caption position ('top' for lesson screens)
  steps: [
    {
      caption: 'Tap Settings.',              // big caption AND the printed step text: plain words, short sentences
      detail: 'Optional extra help.',        // printed under the step and on the Help page
      shot: 'settings',                      // screenshot file name (taken BEFORE the tap, so it shows what to tap)
      tap: { text: 'Settings', sel: 'nav.tabs button', exact: true },   // outlined in the picture, dotted + ringed in the video
      action: async (h) => { /* typing, swiping, waiting: anything more */ },
      before: async (h) => { /* set the screen up first */ },
      highlight: '.xp-card',                 // outline something when there is nothing to tap
      hold: 5000,                            // optional: keep the caption up longer (ms)
    },
  ],
}
```

Keep it under about 12 steps and 30-90 seconds. For something a web page cannot show (Safari's own menus), set `mock: true`
and give each step `mock: '<name in lib/mockups.mjs>'`, which makes an illustrated, PDF/text-only guide.

## After the app UI changes

Rerun `npm run guides` (or `--only=` the affected guides). A step that cannot find its button fails with the step number and caption,
for example `sign-in step 4 ("Tap Send code."): not found within 40000ms`; fix the storyboard text or selector and rerun.
The pictures and videos always show the app as built in `app/dist`.

## Known limits

* Captions are English only (owner decision). The wording is AI-written and has not been proofread.
* The microphone permission prompt and the phone's own silent switch cannot be shown by a web page: those steps use text and labelled drawings.
* The fake microphone in headless Chrome plays a beep, so the speaking guide's "result" shows the app's real "could not hear a clear voice" message rather than a tone score.
* Screenshots show the app on a Windows/Chrome renderer (fonts, emoji and the scrollbar-less look differ slightly from an iPhone).
