# TC Trainer

A mobile-friendly web app (PWA) for practicing Taiwanese Mandarin vocabulary with
spaced repetition, covering Books 1–5 of the class's *Let's Learn Mandarin* series
(1,668 words). It works in any modern browser on iPhone, Android and desktop,
can be added to the home screen, and works offline.

## Exercises

Each exercise has its own spaced-repetition schedule per word, so a student
who reads 好 easily but can't write it gets writing practice without being
drilled on reading.

| Exercise | Shows | Student does | Graded by |
|---|---|---|---|
| **Pinyin quiz** | characters | picks the pinyin from 4 options (wrong options are mostly the same word with one tone changed) | the app |
| **Meaning quiz** | characters | picks the English meaning from 4 options | the app |
| **Speaking** | characters | records themselves (recording stops by itself when they finish speaking; **Try again** starts a new recording straight away); sees their pitch drawn over the model voice's with a tone check per syllable; compares by ear; optional speech-recognition check. After the word cards a session adds a few **full dialogue lines** from the ticked lessons (about one per three words, 2 to 6; setting *Include full sentences in Speaking practice*), done like the guided lesson's speak-line step; they count as speaking answers for the day but do not create or rate flashcards (sentence-level spaced repetition is a separate project; a small local history in `localStorage` only steers which lines come up) | the app, from the tone check (the student can correct it); sentences pass on characters AND tones, or self-report |
| **Writing** | pinyin + English | writes each character stroke by stroke (a new word is tried unguided 5 times first; guided tracing over an outline follows only as much as those tries need) | the app, from stroke mistakes |
| **Flashcards** | characters / English / audio | recognition, recall and listening cards; taps **Knew it** or **Not yet** | the app, from the answer and how long they thought |

Every exercise ends with one **Next →** button (or Enter) and says when the
word comes back. Students never rate themselves on Again/Hard/Good/Easy: the
app grades each answer (`src/lib/grading.ts`). Wrong → Again; right but slow
(over 8 seconds), right only after **Try again**, or with the pronunciation
shown → Hard; otherwise Good. Easy is never given automatically, since it
stretches the next interval a lot. Speaking keeps a **Count it as
correct/wrong** link because the tone check is sometimes wrong. When nothing
can be measured (no recording, a neutral-tone word, no stroke data) the
student answers yes or no.

Other features:

- **Practice as much as you like.** Each exercise first serves today's plan
  (due reviews plus up to the daily number of new words from the ticked
  lessons). After that, **Keep practicing** gives 10 more at a time: new
  words first, then the words most likely to be forgotten, reviewed early
  (skipping words answered correctly in the last hour).
- **No needless repeats.** A new word answered correctly counts as learned
  straight away (next review in about two days). A missed word comes back a
  minute later until it's answered correctly, and a word answered correctly
  twice in a row in a session doesn't come back in it (a miss starts the count
  again). Writing is graded by stroke count: a character may have
  ceil(strokes / 5) stroke mistakes (none for one stroke) and still be Good.
  Each lesson page can drill all of its words in any exercise, as often as
  wanted.
- **Daily goal and streak.** A day is complete, and extends the streak, when
  the student has (1) done the reviews that are due in the ticked lessons (or
  50 of them, so a backlog after a break can't block a day), (2) done a
  Speaking or Writing exercise (10 answers or a finished session), and (3)
  given their daily number of answers, which they choose the first time
  (20, 40 or 60; changeable in Settings). Reviewing words when they're due is
  what makes spaced repetition work, and producing words builds stronger
  memory than recognizing them. Days recorded before this rule keep the old
  one (any exercise done), so no streak was lost (`src/lib/goal.ts`,
  `src/lib/streak.ts`).
- **Streak freezes.** Every 7 complete days in a row earn a freeze (one can be
  saved). A missed day uses it and the streak carries on.
- **Celebration.** Completing the day plays a full-screen celebration once:
  confetti, the streak ticking up, and the day's answers, accuracy and time,
  with a bigger version at milestones (7, 30, 100 days…). It's a still screen
  for students who turn on reduced motion, nothing flashes, and Continue,
  Enter or Escape closes it.
- **Reminders (opt-in).** Off by default. The first time the app is opened
  from the Home Screen it offers them once; they can be turned on or off and
  the time changed in Settings → Reminders (default noon). A daily reminder
  comes at that time only if the day isn't complete, and on Sundays a short
  progress summary instead (days complete, answers, accuracy, new words, and
  the biggest improvement since last week). On iPhone/iPad this needs iOS
  16.4+ and the app added to the Home Screen.
- **Ticked lessons only.** Every drill, Keep practicing and Practice weak
  words use only words from the lessons ticked on the home screen. Words from
  unticked lessons keep their schedule and come back when their lesson is
  ticked again. (The lesson page's "Practice all words" drills that lesson
  whether or not it's ticked.)
- **Weak words**: cards from any exercise that were forgotten, missed in the
  last two weeks, or are most likely to be forgotten now. Words missed 6+
  times are flagged as "tricky".
- **Lesson browser** with every word, audio and progress.
- **Pinyin, Zhuyin (ㄅㄆㄇ) or both**, with optional tone colors.
- **Offline and installable, one book at a time.** The app itself (under 1 MB)
  is saved automatically. Each book's audio and stroke data (1–4 MB) is saved
  only when the student taps **⬇ Save offline** on the lesson list or in
  Settings → Offline books, and can be removed again. Books that aren't saved
  still work online. Saved books pick up changed files automatically after an
  update.
- **Backups.** Settings → Your data downloads a backup file (progress, answer
  history, streak, settings and tone-check calibration) and restores one on
  this or another device, after showing what's in it and asking to confirm.
  Older backup files are accepted; their streak history is rebuilt from the
  answers. Progress otherwise stays on the device; accounts and syncing are
  the next phase.
- **Download progress and updates.** On the first visit a banner shows
  "Saving for offline use… 45%, keep this page open" until every file is on
  the device. New versions download in the background and install by
  themselves at a quiet moment (never during a lesson or while typing)
  behind a full-screen "Updating TC Trainer" progress dialog, then the app
  reloads (no need to re-add the home-screen icon). **Check for updates**
  in Settings starts it on request. Settings shows the version.

## Tone checking

The Speaking exercise checks tones on the device. Nothing is uploaded, and it
works offline and in the iPhone home-screen app. How it works
(`src/lib/tones/`):

1. **Pitch** (`pitch.ts`): YIN pitch tracking every 10 ms between 65 and
   550 Hz, a voicing gate, octave-jump repair and median smoothing.
2. **Syllables** (`segment.ts`): the voice is split into the word's
   syllables, using pauses where there are any and loudness dips near where
   the expected syllable lengths put a boundary (neutral-tone syllables are
   shorter).
3. **Tones** (`classify.ts`): each syllable's pitch at five points, in
   semitones relative to the speaker's mid pitch, is compared with Taiwan
   tone templates (separate ones for the middle and end of a word). A
   word-final tone 3 passes as either the full dip-and-rise used in the model
   audio or the low fall common in Taiwan speech; in the middle of a word
   tone 3 stays low. Height and direction of movement both count, and the
   templates may shift and scale to fit the speaker's voice. Third-tone
   sandhi is applied to the expected tones, and neutral tones aren't graded.
4. **The learner's voice** (`analyze.ts`): the app remembers the student's
   median pitch over their recordings (on the device). The first five
   recordings are treated as calibration and checked more loosely. Settings
   has a strictness option and a "reset voice calibration" button.

The design follows SpeakGoodChinese 3 (rule-based templates scaled to the
speaker), re-implemented for Taiwan Mandarin. No code was copied: SGC3 is
GPL. See `../research/pronunciation-and-tones.md`.

**Measured accuracy** on Microsoft's Taiwan voices, at the Normal setting:

| Voice | Correct tone accepted | Wrong tone accepted |
|---|---|---|
| HsiaoChen (the app's audio, both books, full third tones) | 92% | 5% |
| HsiaoYu (female, Book 1, the voice's own low third tone) | 88% | 7% |
| YunJhe (male, Book 1, not used for tuning) | 62% | 18% |

The templates were measured from the two female voices, so their numbers are
optimistic (Book 2's words weren't used for tuning and scored the same as
Book 1's). The male synthetic voice drops in pitch unusually strongly across
a word. Real learners, and especially low voices, will do worse than the top
rows: treat the check as a coach, not a judge. A known weak spot: a tone 3
at the end of a word right after a tone 2 (蘋果 píngguǒ, 牛奶 niúnǎi) is
sometimes heard as falling. **Recordings of real students
and teachers are the most valuable next step for tuning.**

### Re-tuning

```sh
# Extra voices to test against (not committed):
npm run audio:edge -- --voice zh-TW-HsiaoYuNeural --out tools/voices/zh-TW-HsiaoYuNeural
npm run audio:edge -- --voice zh-TW-YunJheNeural --out tools/voices/zh-TW-YunJheNeural
npm run dev   # then open http://localhost:5173/tools/tune.html
```

The harness reports accuracy, a confusion table, false-accept rates for
different margins, and each tone's average shape (the numbers to copy into
`TEMPLATES` in `classify.ts`). To tune with real people, put their
recordings in a folder named by word ID (`b1-1-1.mp3`, …) and add it to
`VOICES` in `tools/tune.ts`.

## iPhone notes

These were written without access to a real iPhone: the code is defensive and unit-tested with fakes
(and the resource lifecycles are checked in Chrome by `e2e/lib/mic.mjs`), but the iOS behaviour itself
needs a check on a device.

Fixed (as far as the code can):

- **Bugging out after 2-3 recordings.** Every recording used to open a new microphone request and a new
  `AudioContext` for the loudness meter, and decoding opened another. Now there is one lazily created
  analysis `AudioContext` (`lib/audioContext.ts`, closed on `pagehide`) and one microphone stream
  (`lib/mic.ts`) reused by every attempt. The stream is muted between attempts and released after 45 s idle,
  when the page is hidden, a few seconds after leaving a speaking screen, or by "Reset microphone" (offered after two failures in a row).
  `Recorder`/`Capture` ignore late events from a dropped recording and cannot overlap.
- **Other apps' audio cut off.** With "Let other apps' audio keep playing" (Settings, on by default) the app sets
  `navigator.audioSession.type = 'ambient'` for word/clip audio, speech and sound effects, and
  `'play-and-record'` only while the microphone is open (`lib/audioSession.ts`). Ambient audio follows
  the iPhone silent switch: on silent, the app is silent too. Turn the setting off to play regardless.
  Needs Safari 16.4 or later; elsewhere it does nothing.
- **Microphone permission.** The app asks once per launch and reuses that stream. A short note says so the first time.
  If the microphone is blocked it points to Settings.

Cannot be fixed from a web page:

- iOS asks for the microphone again each time a home-screen app is opened after being closed (a WebKit limitation).
- **The ping** is most likely the system dictation sound that plays when speech recognition starts. It cannot be
  suppressed from web code, so "Check words by voice" is off by default in an iPhone home-screen app and the app
  then checks tones only. Where the browser has a recogniser, the speaking screens offer a one-tap "Turn on word
  checking" (`components/WordCheckNotice.tsx`, `lib/wordCheck.ts`) with one honest note about the permission and the
  sound; recognition is unreliable in home-screen apps, so if it is refused (`not-allowed`, `service-not-allowed`,
  `audio-capture`) the screen says so, that attempt and later ones in the session are tones-only (the recording is
  never affected), and "Try word checking again" re-enables it.
- **Syllable boundaries.** The tone check knows how many syllables to expect, so `lib/tones/segment.ts` finds exactly
  that many by dynamic programming over loudness, voicing and valley evidence with duration priors (the earlier
  free-form detector remains as the fallback, and is used for one-syllable targets). Quiet recordings are brought
  up to level before pitch tracking (`normalizeGain`). Measured on synthetic speech only (`segment.test.ts`); not on real iPhone audio.
- Ambient audio and the silent switch, as above.

## Running it

```sh
npm install
npm run dev       # development server at http://localhost:5173
npm test          # unit tests (pinyin, zhuyin, quizzes, tone checking)
npm run build     # production build in dist/
npm run preview   # serve the production build
```

## Word lists

The app reads `src/data/words.json`, generated from every book's list in
`../sources/`: `BookN_corrected.csv`, or `BookN.csv` if that book hasn't been
reviewed yet.

```sh
npm run vocab
```

This also copies stroke data for every character into `public/hanzi/` so the
writing exercise works offline. Word IDs are `b<book>-<lesson>-<order>`
(e.g. `b2-3-14`). A word repeated verbatim later (same characters, pinyin and
meaning, e.g. 和 and 今天 in Book 1) shares one set of cards. Book 2's 得 děi
("must") is a different word from Book 1's 得 de, so it gets its own.

### Adding a book

1. Put the list in `../sources/BookN.csv` (Books 1–5 were converted from the
   class's Anki decks, `../sources/*.apkg`) with the columns
   `Traditional Characters, Pinyin, English, Lesson Number, Lesson, Order`
   (and optionally `Part of Speech`). Books 1 and 2 came from the class's
   Anki decks.
2. Check the pinyin (Taiwan readings; see `../sources/Book1_pinyin_changes.md`
   for the conventions) and save the result as `BookN_corrected.csv`.
3. `npm run vocab`, then `npm run audio:edge` to record only the new words.
   Add any single characters a voice might misread to
   `src/data/speech-overrides.json` first.
4. `npm run build` lists each book's files for the offline downloads
   (`scripts/book-packs.mjs` → `public/books.json`); nothing else is needed.

## Audio

Every word has a Taiwan-accent recording in `public/audio/`, made with
Microsoft's zh-TW HsiaoChen voice through edge-tts (`npm run audio:edge`,
no account needed). A third tone at the end of a word, including every
single-character third-tone word, is reshaped into the full dip-and-rise
(214) that textbooks teach: the voice on its own says a short low fall.
`scripts/tone3.py` does this with Praat (`pip install praat-parselmouth
lameenc`); it's only a build tool, so Praat's GPL license doesn't apply to the
app. A third tone in the middle of a word is left low, as speakers say it. The official Azure route (`npm run audio`) and teacher
recordings are covered in **[AUDIO_SETUP.md](AUDIO_SETUP.md)**. Words without
a recording fall back to the device's built-in Chinese voice.

`src/data/speech-overrides.json` makes the voice say a same-sounding
character for words it would otherwise misread (e.g. 和 as hàn).

## Guided lessons

A guided lesson walks through one textbook lesson the way a language app does:
new-word cards, the dialogue with line-by-line audio, a grammar note, then
generated exercises (word quizzes, matching, cloze, word order, listen-and-pick,
translate, who-said-it, speak-a-line). Wrong answers cost a heart (5 per run,
no timer; Settings can turn hearts off) and come back later in the run. Finishing
a run writes a record to the `lessons` table, adds to the day's answers and XP
(it does not change the day-complete rule), and rates the word cards that
`vocab-choice` steps touch. Leaving early keeps the answers but does not mark
the lesson complete. Only **Book 4 (lessons 1-10)** has lesson files so far; a
lesson without one simply shows no "Guided lesson" card.

**New words are drilled one by one.** Right after each new-words card, every word on it gets one short
question, in the card's order: see the hanzi and build the pinyin. A miss comes straight
back. Only after that do the quizzes and the matching exercise (match-pairs) use those words; words you already know
(in Review) get no card and no drill. These drill steps (`vocab-choice` with `drill: true`) are never trimmed or
reordered and do not count against `maxExercises`; they pay 5 XP (4 on a retry). The "~N steps" on the lesson page is
`estimateSteps` (lib/lesson/estimate.ts, checked against the planner by a test), written to `lessons/index.json`. A card larger than
`DRILL_MAX_PER_BLOCK` (8) words drills the rest after the next card (lib/lesson/generate.ts).

**Pinyin answers are built like a sentence.** Wherever the answer is pinyin (the lesson's pinyin questions, the new-word
drills and Practice > Pinyin), the learner fills an answer line with one slot per syllable: tap a toneless syllable tile
(the word's own syllables plus look-alike distractors, all different sounds, 4-6 tiles), then a tone 1-5 (5 = neutral) in
the one shared row; the toned syllable goes on the line and its tile is used up. A tone before a tile is ignored with a
hint. Undo removes the last syllable (tapping a placed one removes it and the rest); Check answer is enabled only when the
line is full and is never pressed for the learner. Right only when every slot has the right sound AND tone; the slots then
show green (right), yellow (right sound, wrong tone) or red (wrong sound), with marks and words, and the feedback says
"Right sound, wrong tone." or "Different sound." There are no keyboard shortcuts for it by design (real buttons only).
Words of more than 6 syllables get no such question in lessons. (lib/pinyinPick.ts, components/PinyinBuild.tsx.) Runs
saved before this keep their old toned-option steps.

**The English translations of the dialogues are draft, AI-written text and have
not been reviewed by a person.** The hanzi and pinyin come from the textbook PDF;
the grammar notes are parsed from it and some are omitted where parsing failed.
Check them before relying on them.

How a lesson is built (all of this runs on the author's machine; none of it ships):

```sh
# Python tools use the venv at ../.work/lessonmode/venv (pymupdf, pypinyin, faster-whisper, numpy, av)
../.work/lessonmode/venv/Scripts/python.exe scripts/lesson-draft.py --book 4 --lesson 5   # text: PDF -> public/lessons/4-5.json
../.work/lessonmode/venv/Scripts/python.exe scripts/lesson-audio.py --book 4 --lesson 5   # audio: cut, QA, mono 32 kbps MP3 + clip times
npm run lessons                                                                             # validate everything, write lessons/index.json
```

* `scripts/lesson-draft.py` reads `../sources/books/Textbook<N>.pdf`. The book
  has no English for the dialogues, so those come from
  `scripts/lesson-overrides/<book>-<lesson>.json` (`english`, plus optional
  `setting`, `title`, `speakers`, per-line fixes, grammar edits and `audio`
  hints). A missing translation is left empty so validation fails instead of
  shipping a gap.
* `scripts/lesson-audio.py` takes the book's Text track from `../sources/audio/`
  (far too large to ship), finds line boundaries by silence, checks each line
  with a speech-to-text round trip, and writes one CBR mono MP3 per lesson to
  `public/lessons/audio/` with `{start, end}` offsets in the JSON. A lesson that
  fails the check ships no audio and the app uses the computer voice.
* `npm run lessons` (also the first step of `npm run build`) validates each
  lesson file and its audio. `npm run packs` then lists each lesson's JSON and
  track in its book's offline pack, so "Save offline" also saves the lessons.
  `lessons/index.json` is precached with the app.
* Lessons are plain data (`src/lib/lesson/types.ts`); the exercises are generated
  from them when a run starts (`generate.ts`), so a lesson with no audio or no
  dialogue still produces the word block.

Smoke test (real browser, production build): from `../.work/`, `node lesson-mode.mjs`
(needs `npm run build` first). It plays Book 4 Lesson 5, checks hearts, audio,
saved progress, backups, the database upgrade and offline use, and saves screenshots
to `../.work/shots/`. `--only=lesson|dexie|offline` runs one part; `--only=coverage`
plays every Book 4 lesson (slow).

## Deploying for free

The app is deployed on Cloudflare Workers (free plan) by Workers Builds from
the repository root: it runs `npm run build` (root `package.json`) and then
`npx wrangler deploy` (root `wrangler.jsonc`). Static files are free and
unlimited, so a whole school downloading every book costs nothing, and
per-book downloads keep each phone's storage and data use down. The app also
works on any static host (Cloudflare Pages, Vercel), but without reminders,
which need the Worker.

Students open the link and use **Share → Add to Home Screen** (iPhone) or
**Install app** (Android/Chrome). Every push to the main branch redeploys.

**Two hosts.** The canonical address is https://tctrainer.app (www redirects to it); the old tctrainer.jaibock.workers.dev keeps working with an in-app notice until 4 January 2027, then redirects. See "Two hosts" in the repository `CLAUDE.md` for the config, the redirect rules and the Cloudflare token permissions the deploy needs for Custom Domains.

### Reminder server

Notifications need a small server, which runs on the same free Cloudflare
Worker (`../worker/`, configured in `../wrangler.jsonc`). Only `/api/*` runs
code; everything else is static files. One SQLite-backed Durable Object keeps,
for each device that turned reminders on: its push subscription, time zone,
reminder time, the last day it completed its goal and when it last opened the
app. No names, emails or study data: the server sends a bare "daily" or
"weekly" signal, and the service worker writes the text from the device's own
records. The VAPID keys are made by the server on first use and kept in the
Durable Object, so there are no secrets to configure. A cron runs every 5
minutes and sends at most 40 messages per run, at most one a day per device,
within 3 hours after its reminder time, and nothing to devices unused for a
week. That stays well inside the free plan (100,000 requests and 100,000
storage writes a day, 5 cron schedules per account).

```sh
cd ..                # repository root
npm test             # Worker tests: encryption checked against the reference library, schedule rules
npm run typecheck
npx wrangler dev --test-scheduled   # local Worker; GET /__scheduled runs the cron
```

## Testing and CI

From the repository root:

```sh
npm ci && npm ci --prefix app   # once; also points git at .githooks/
npm run check                   # Worker typecheck + tests, app lint + tests + lesson validation + build
```

`npm run check` is what CI runs, and `.githooks/pre-push` runs it before every
`git push` (skip once with `git push --no-verify`). GitHub Actions
(`.github/workflows/ci.yml`) runs it on every pull request and on pushes to
`main`, then runs the browser smoke test in `e2e/` (see `e2e/README.md`). CI
also fails if the build would change the committed `public/books.json` or
`public/lessons/index.json`, which means a lesson was edited without
rebuilding. Cloudflare deploys `main` after a push, but its build does not run
the tests, so protect `main` on GitHub (Settings → Branches → require the
"Lint, test, build" check) and merge through pull requests.

## Project layout

```
scripts/build-vocab.mjs     sources/BookN*.csv → src/data/words.json
scripts/generate_audio_edge.py  edge-tts → public/audio/ (no account)
scripts/tone3.py            full dip-and-rise for word-final third tones (Praat)
scripts/generate-audio.mjs  Azure TTS → public/audio/ (official, needs a key)
src/lib/pinyin.ts           pinyin parsing, tones, pinyin → zhuyin
src/lib/srs.ts              FSRS scheduling, new-card rules, weak words
src/lib/goal.ts             what makes a day complete; today's progress
src/lib/streak.ts           streaks and streak freezes
src/lib/notifications.ts    opt-in reminders: permission, subscribe, check in with the server
src/lib/digest.ts           reminder and weekly summary text, written on the device
src/components/Celebration.tsx  full-screen day-complete celebration
../worker/                  reminder server (Cloudflare Worker + Durable Object, Web Push)
src/lib/db.ts               IndexedDB (Dexie): cards + append-only review log
src/sw.ts                   service worker: offline app, saved books, download progress, updates on request
src/lib/books.ts            per-book offline downloads (save, remove, refresh changed files)
src/lib/backup.ts           backup files: create, check, restore
scripts/book-packs.mjs      each book's files, sizes and hashes → public/books.json
src/lib/pwa.ts              registers it; status for the download/update banner
src/lib/audio.ts            recorded audio with speech-synthesis fallback
src/lib/voice.ts            microphone recording and speech recognition
src/lib/tones/              pitch tracking, syllable splitting, tone checking
src/components/ToneChart.tsx  learner vs. model pitch chart with per-syllable verdicts
tools/tune.ts               dev-only tone-checker accuracy harness
src/lib/distractors.ts      wrong answers for the multiple-choice quizzes
src/components/Review.tsx   study session: shows each card with its exercise
src/components/exercises/   Choice, Speak, Write and Flashcard exercises
src/lib/lesson/            guided lessons: types, validate/load, plan generation, grading, run state, clips, completion
src/components/lesson/     guided-lesson screens (GuidedLesson, StepFrame, Teach, DialoguePlayer, Summary, steps/)
scripts/build-lessons.mjs   validates public/lessons/*.json, writes lessons/index.json
scripts/lesson-draft.py     textbook PDF → lesson JSON (authoring; see Guided lessons)
scripts/lesson-audio.py     lesson audio: cut, QA, transcode, clip times (authoring)
scripts/lesson-overrides/   hand-written English and fixes per lesson
public/lessons/             lesson JSON and one audio track per lesson (Book 4 so far)
public/hanzi/               stroke data (Make Me a Hanzi, Arphic Public License)
```

## Accounts go-live checklist

Optional accounts, sync and the leaderboard are built but dark: both flags are `"0"` in
`wrangler.jsonc` and there is no D1 binding, so nothing is visible and every account route answers 404.
The owner does these steps (none can be done by the code alone):

1. **Create the database**: `npx wrangler d1 create tctrainer`. It prints a `database_id`.
2. **Paste the id**: copy the `d1_databases` block from `wrangler.accounts.example.jsonc` into
   `wrangler.jsonc` with that id. Add the binding only after the database exists, otherwise the deploy can fail.
3. **Apply the migrations**: `npx wrangler d1 migrations apply tctrainer --remote`
   (the files are in `worker/migrations/`).
4. **Set the secrets**: `npx wrangler secret put AUTH_SECRET` (a long random string),
   `npx wrangler secret put EMAIL_API_KEY` (the email provider's key), and optionally `ADMIN_TOKEN`.
5. **Sending domain**: pick the provider (Resend free plan is the default) and verify a sending domain, ideally a
   `mail.` subdomain you control. Add the SPF, DKIM and DMARC (`p=none` first) DNS records exactly as the provider
   shows. Set the vars `EMAIL_PROVIDER` (`resend`) and `EMAIL_FROM` (`TC Trainer <login@mail.example.org>`).
   The `dev` provider refuses to run while `ENVIRONMENT` is `production`.
6. **Test with an allow-list**: set `ALLOWLIST_EMAILS` to your own address, then flip `FEATURE_ACCOUNTS` to `"1"`
   and check that a real code email arrives. `GET /api/config` shows what is on.
7. **Flip the flags**: remove the allow-list for everyone; set `FEATURE_LEADERBOARD` to `"1"` for the pilot class.
   A flag only takes effect when the `DB` binding exists.
