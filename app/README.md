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
| **Speaking** | characters | records themselves (recording stops by itself when they finish speaking; **Try again** starts a new recording straight away); sees their pitch drawn over the model voice's with a tone check per syllable; compares by ear; optional speech-recognition check | the app, from the tone check (the student can correct it) |
| **Writing** | pinyin + English | writes each character stroke by stroke (new words are traced over an outline first) | the app, from stroke mistakes |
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
  three times in a session doesn't come back in it.
  Each lesson page can drill all of its words in any exercise, as often as
  wanted.
- **Daily goal and streak.** A bar at the top fills as the student does each
  of the five exercises (an exercise counts after 10 answers or one finished
  session). A day with at least one exercise done extends the streak, shown
  with the last seven days. All of this stays on the device.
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
  the device. New versions download in the background and show
  **Update now**; tapping it reloads into the new version (no need to
  re-add the home-screen icon). An update that wasn't applied takes effect
  the next time the app is opened. Settings shows the version.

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

## Deploying for free

The app is a static site, so any static host works. Cloudflare doesn't
charge for static files: requests to them are free and unlimited, so a whole
school downloading every book costs nothing. Per-book downloads keep each
phone's storage and data use down. Settings for both options
below: root directory `app`, build command `npm run build`, output directory
`dist`.

- **Cloudflare Pages** (recommended): free with no usage restrictions that
  matter here. Workers & Pages → Create → Pages → connect the GitHub
  repository.
- **Vercel Hobby**: works the same way (Add New → Project → import the
  repository; it detects Vite). The free Hobby plan is for personal,
  non-commercial use. Sharing with classmates fits that; if the school adopts
  the app officially, Cloudflare Pages avoids the question.

Students open the link and use **Share → Add to Home Screen** (iPhone) or
**Install app** (Android/Chrome). Every push to the main branch redeploys.

## Project layout

```
scripts/build-vocab.mjs     sources/BookN*.csv → src/data/words.json
scripts/generate_audio_edge.py  edge-tts → public/audio/ (no account)
scripts/tone3.py            full dip-and-rise for word-final third tones (Praat)
scripts/generate-audio.mjs  Azure TTS → public/audio/ (official, needs a key)
src/lib/pinyin.ts           pinyin parsing, tones, pinyin → zhuyin
src/lib/srs.ts              FSRS scheduling, new-card rules, weak words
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
public/hanzi/               stroke data (Make Me a Hanzi, Arphic Public License)
```
