# Guided Lesson Mode: Design Contract

*Architect: October 2026. Paths are relative to `TCTrainer/app/` unless they start with `../`. Nothing here is implemented yet. The TypeScript in section 1 is the contract: WP-A copies it verbatim into `src/lib/lesson/types.ts`.*

## 0. Decisions at a glance

| Question | Decision |
|---|---|
| Content file | One JSON per lesson: `public/lessons/<book>-<lesson>.json` (e.g. `4-5.json`, same key as `lessonKey()`), plus a generated `public/lessons/index.json`. |
| Authored vs generated | **Authored:** intro text, dialogue (hanzi/pinyin/english/segmentation/audio ranges), grammar notes + examples, comprehension questions, a few grammar drills. **Generated at runtime** (seeded, pure): vocab quizzes, match-pairs, cloze, word-order, listen-pick, translate, who-said, speak-line. |
| Steps are plain data | Every step is a fully resolved, JSON-serializable object (options already chosen). Authored and generated steps share one type, so the runner and UI never care where a step came from. |
| Audio | **One CBR mono MP3 per lesson track with `{start,end}` sprite offsets** (not per-line files). Falls back per line to `speakText` TTS when a line has no clip or the track fails to load. |
| Offline | Lesson JSON + audio track are listed in the owning book's pack (`scripts/book-packs.mjs`), served by the existing `isBookFile` path in `sw.ts`. `lessons/index.json` is precached with the app shell. |
| SRS | Only `vocab-choice` steps rate **existing word cards** via `rate()`. No new card kinds, no Dexie change for SRS. Sentence steps are not scheduled in v1. |
| Dexie | **Version 3**: one new table `lessons` (per-lesson completion record). No upgrade function. `DayRecord` gains an optional `xp`. Backup format 3. |
| Hearts | 5 per run, local to the run, no refill timer, no paywall. Out of hearts offers *restart exercises* or *continue without hearts (no bonus XP)*. A Settings toggle turns hearts off. |
| Goal/streak | Lesson answers count in `DayRecord.answers` (key `lesson`; `speak-line` counts as `speaking`; SRS-rated steps are counted by `rate()` itself). XP is a new, separate number and does **not** change the day-complete rule. |
| Loading | `React.lazy` for the whole feature; lesson JSON fetched on open. Nothing guided-lesson-related enters the main bundle except one `lazy()` call and a 1 KB index fetch. |

---

## 1. Content schema

### 1.1 Types (`src/lib/lesson/types.ts`)

```ts
export const LESSON_SCHEMA = 1

/** A span of a named audio track, in seconds. */
export interface ClipRef { track: string; start: number; end: number }

export interface AudioTrack {
  /** Path under public/, e.g. "lessons/audio/4-5-text.mp3". Must be inside lessons/audio/ (see 1.4). */
  src: string
  /** Total seconds; build script checks every ClipRef end <= duration. */
  duration: number
  bytes: number
}

/** One word-sized chunk of a sentence. Chinese has no spaces, so segmentation is authored. */
export interface Seg {
  /** Hanzi (or punctuation: then `p` is ""). */
  h: string
  /** Pinyin with tone marks for this chunk, syllables joined without spaces if >1 e.g. "yèshì". */
  p: string
  /** Set when the chunk is a vocabulary word of this or an earlier lesson (words.json id). */
  wordId?: string
}

export interface Speaker {
  name: { zh: string; pinyin: string; en: string }
  /** Which side the bubble sits on. */
  side: 'left' | 'right'
}

export interface DialogueLine {
  /** Unique in the lesson, e.g. "d1-3". */
  id: string
  speaker: string // key into Dialogue.speakers
  hanzi: string
  pinyin: string // whole line, space-separated words, as printed in the book
  english: string
  /** Segmentation. join(h) must equal hanzi (build script checks). Required for cloze / word-order / speak. */
  segs?: Seg[]
  audio?: ClipRef
  /** Text to give TTS when there is no clip, if `hanzi` is misread (cf. data/speech-overrides.json). */
  tts?: string
  /** Set false to keep the line out of generated exercises (too long, idiom, etc.). Default true. */
  practice?: boolean
}

export interface Dialogue {
  id: string // "d1"
  title?: { zh: string; en: string }
  /** One-line English scene setting shown above the bubbles. */
  setting?: string
  speakers: Record<string, Speaker>
  lines: DialogueLine[]
}

export interface GrammarExample {
  hanzi: string; pinyin: string; english: string
  segs?: Seg[]
  audio?: ClipRef
  /** If the example is a dialogue line, its id (audio/segs then come from the line). */
  lineRef?: string
}

export interface GrammarNote {
  id: string // "g1"
  title: { zh?: string; en: string }
  /** Pattern formula shown large, e.g. "不管 + Q-word / A還是B，都 + V". */
  pattern: string
  /** Paragraphs; **bold** and nothing else is interpreted. */
  explanation: string[]
  examples: GrammarExample[]
  /** Common mistake / contrast, shown in a warning-colored box. */
  watchOut?: string
}

/** Cards shown before any question. */
export type IntroCard =
  | { kind: 'vocab'; wordIds: string[]; note?: string }          // 3-4 words, each with a play button
  | { kind: 'text'; title: string; body: string[]; image?: string } // culture/context blurb
  | { kind: 'grammar'; grammarId: string }
  | { kind: 'dialogue'; dialogueId: string }

export type Block = 'vocab' | 'dialogue' | 'grammar' | 'speak'

export interface GenerateConfig {
  /** Order of practice blocks. Default ['vocab','dialogue','grammar','speak']. */
  flow?: Block[]
  /** Hard cap on graded steps in one run. Default 36. */
  maxExercises?: number
  /** Words per intro-vocab card. Default 4. */
  introBatch?: number
  /** Speak-line steps to include (picks the shortest practice-able lines, max 8 syllables). Default 3. */
  speakLines?: number
  /** Word ids that must never appear as a distractor (near-synonyms of an answer). */
  neverDistract?: string[]
}

export interface LessonFile {
  schema: typeof LESSON_SCHEMA
  /** lessonKey(book, lesson), e.g. "4-5" */
  id: string
  book: number
  lesson: number
  title: { zh: string; pinyin: string; en: string }
  /** Shown on the start screen. */
  blurb?: string
  estMinutes: number
  audio?: { tracks: Record<string, AudioTrack> }
  intro: IntroCard[]
  dialogues: Dialogue[]
  grammar: GrammarNote[]
  /** Hand-written steps only. Generated ones are never stored here. */
  steps?: AuthoredStep[]
  generate?: GenerateConfig
}
```

### 1.2 Step union (`src/lib/lesson/steps.ts`)

```ts
export type Phase = Block   // where in the run a step is placed

interface StepBase {
  /** Stable within a plan: `${type}:${ref}`; a requeued copy keeps the id and bumps `attempt`. */
  id: string
  phase: Phase
  /** 0 on first showing; incremented each time it is requeued after a mistake. */
  attempt: number
  /** Optional authored explanation shown in the feedback sheet after answering. */
  explain?: string
}

// ---- Teaching steps: no grading, no hearts, no requeue -------------------
export type TeachStep =
  | (StepBase & { type: 'intro-vocab'; wordIds: string[]; note?: string })
  | (StepBase & { type: 'intro-text'; title: string; body: string[]; image?: string })
  | (StepBase & { type: 'intro-grammar'; grammarId: string })
  | (StepBase & { type: 'dialogue'; dialogueId: string })

// ---- Exercise steps ------------------------------------------------------
export type VocabMode = 'hanzi-meaning' | 'hanzi-pinyin' | 'meaning-hanzi' | 'audio-meaning' | 'audio-pinyin' | 'audio-hanzi'

export type ExerciseStep =
  | (StepBase & { type: 'vocab-choice'; wordId: string; mode: VocabMode; options: string[]; answer: string })
  | (StepBase & { type: 'match-pairs'; pairs: { id: string; left: string; right: string }[]; rightKind: 'pinyin' | 'english' })
  | (StepBase & { type: 'cloze'; lineId?: string; segs: Seg[]; blank: number; options: string[]; english: string; audio?: ClipRef; tts?: string })
  | (StepBase & { type: 'word-order'; lineId?: string; prompt: { english: string } | { audio: ClipRef; tts?: string };
      answer: Seg[]; bank: Seg[]; accept?: string[] })
  | (StepBase & { type: 'listen-pick'; lineId: string; audio?: ClipRef; tts?: string; ask: 'line' | 'translation';
      options: { hanzi: string; pinyin: string; english: string }[]; answerIndex: number })
  | (StepBase & { type: 'translate-choice'; lineId: string; hanzi: string; pinyin: string; options: string[]; answer: string })
  | (StepBase & { type: 'comprehension'; dialogueId: string; question: string; options: string[]; answerIndex: number; lineRefs?: string[] })
  | (StepBase & { type: 'speak-line'; lineId: string; hanzi: string; pinyin: string; english: string; audio?: ClipRef; tts?: string })

export type PlanStep = TeachStep | ExerciseStep
/** What may appear in LessonFile.steps: authored exercises whose options are written out. */
export type AuthoredStep = Extract<ExerciseStep, { type: 'cloze' | 'word-order' | 'comprehension' | 'translate-choice' | 'vocab-choice' }>
```

`word-order.accept` lists extra full answers (as concatenated hanzi) for sentences with legitimate alternatives (e.g. 我們/咱們, optional 了). `bank` = answer segs + 1 to 3 distractor segs; runtime shuffles the bank.

### 1.3 Step catalogue: fields, grading, reuse

All grading functions are pure and live in `src/lib/lesson/grade.ts` (WP-B). Common result: `Verdict { correct: boolean; expected: string; nearMiss?: boolean; mistakes?: number }`. "Reuse" names existing helpers; **bold** = new helper the work package must write.

| Step | Source | Student does | Grading rule | Reuses / new |
|---|---|---|---|---|
| `intro-vocab` | generated from lesson words, batches of 4 | reads, taps ▶ per word, Continue | none | `playWord`, `Reading`, `displayPinyin` |
| `intro-text` / `intro-grammar` / `dialogue` | authored | reads; dialogue: plays all / per line, toggles pinyin and English | none; dialogue Continue enabled after ≥1 full play or after 10 s | `Reading`, **clip player**, `Celebration` not used |
| `vocab-choice` | generated; 1-2 per word (modes rotate) | picks 1 of 4 | `option === answer`; SRS grade = `gradeChoice(correct, ms)` | `pinyinOptions`, `meaningOptions`, `displayPinyin`, `playWord`; **`hanziOptions(w)`** (same character count, close lesson, shares a character if possible) |
| `match-pairs` | generated, 4-5 words per step (left hanzi, right pinyin or english) | taps left then right | passes when all matched with <= 2 wrong pairings; otherwise counts as wrong and requeues with new words. Costs at most 1 heart per step | `displayPinyin`, **shuffle/rng** |
| `cloze` | generated from `segs` with a `wordId` seg (blank = that seg) and authored for grammar | picks the missing word, sentence shown with the English | `picked === segs[blank].h` | **`clozeOptions`**: answer + 2-3 words of the same `pos` from this lesson, then neighbors (`distractors.ts` neighbor logic via `STUDY_WORDS`); authored `options` win |
| `word-order` | generated from lines with `segs` (en→zh) and from `listen` (audio→zh); authored for grammar drills | taps tiles into the answer row, Check | `normalizeZh(join(placed)) === normalizeZh(join(answer))` or in `accept`. `nearMiss` = same multiset, wrong order (feedback says so; still wrong) | **`normalizeZh`** (same normalization as `voice.ts`: strips spaces and `，。？！、`, 台->臺), **`buildBank`** |
| `listen-pick` | generated from lines with audio or TTS | hears line (auto-plays once, replay and slow buttons), picks 1 of 3: hanzi+pinyin (`ask:'line'`) or English (`ask:'translation'`) | `picked === answerIndex` | **`lineDistractors`**: other lines of the same dialogue first, then lines from the same book; avoids identical `hanzi` |
| `translate-choice` | generated (zh -> en) | reads the line, picks the English | exact match with `answer` | same distractor source as `listen-pick` |
| `comprehension` | authored (+ generated "who said it" from `speakers`) | answers a question about the dialogue; `lineRefs` highlights the evidence in feedback | `picked === answerIndex` | `Reading` for any pinyin in options |
| `speak-line` | generated: shortest 3 practice-able lines (<= 8 syllables) | plays model, records, sees `ToneChart`, compares by ear | **Never costs a heart, never requeues.** `gradeSpeaking(...)`; pass if grade is not `Again`; if `tonesChecked === 0` fall back to `AnswerButtons` (self-report); if the tone check's right/checked ratio is >= 0.6 it passes (sentence tone checking is untested; README accuracy figures are for single words). Hidden when `!canRecord` | `Recorder`, `analyzeLearner`, `analyzeModel`, `expectedSyllables`, `ToneChart`, `gradeSpeaking`, `canRecognize`/`recognizeOnce`+`heardMatches`, `stopAudio` before recording |

Rejected for v1 (note for later): free typing (English or pinyin) because fuzzy grading is a bug farm; a `tone-pick` for syllables (already covered by `vocab-choice` mode `audio-pinyin`, whose distractors are tone-changed pinyin); writing sentences (the Write exercise stays word-level).

### 1.4 Authored vs generated (`src/lib/lesson/generate.ts`)

`buildPlan(lesson: LessonFile, ctx: { words: Word[]; rng: () => number; speakAvailable: boolean; maxExercises?: number }): PlanStep[]` is pure; the seed is `hash(lessonId + localDate + runNumber)`, so tests are deterministic and a replay gets fresh distractors.

Default plan for a ~25-word lesson (about 30-36 exercises, 8-12 minutes):

1. **Vocab block.** Per batch of 4 words (in `Word.order`): `intro-vocab`, then 4 `vocab-choice` (modes rotate through `hanzi-meaning`, `audio-meaning`, `hanzi-pinyin`, `meaning-hanzi`). After every 2 batches, one `match-pairs`. Words with `repeatOf` or already `State.Review` in IndexedDB get quiz steps only (no intro card).
2. **Dialogue block.** `intro-text` cards from `lesson.intro`, then `dialogue` (player), then, for a spread of lines: 2 `listen-pick`, 1-2 `comprehension` (authored first, then generated who-said), 3 `cloze`, 2 `word-order` (en->zh), 1 `word-order` (audio->zh), 2 `translate-choice`. Lines with `practice:false` or no `segs` are skipped for the segs-based types.
3. **Grammar block.** per `GrammarNote`: `intro-grammar`, then authored `steps` with `phase:'grammar'` that mention it, else generated `cloze`/`word-order` from `examples` that have `segs` (blank = the pattern keyword).
4. **Speak block.** `speakLines` x `speak-line`.
5. Post-processing: no two consecutive steps of the same `type` (swap neighbors), at most 6 steps without a teaching or audio step, trim to `maxExercises` by dropping generated steps from the middle first (never authored comprehension/grammar drills).

If a lesson has no `segs`, no dialogue, or no audio, the matching steps are simply not generated; the lesson still runs on vocab + grammar. This is what lets Book 1-3 lessons get a useful lesson from `words.json` alone: **a lesson file with only `id/book/lesson/title/intro:[]/dialogues:[]/grammar:[]` is valid** and produces the vocab block.

### 1.5 JSON example (illustrative; the real text comes from Textbook4.pdf in the authoring work package)

```json
{
  "schema": 1,
  "id": "4-5",
  "book": 4,
  "lesson": 5,
  "title": { "zh": "夜市", "pinyin": "Yèshì", "en": "The Night Market" },
  "blurb": "Two friends talk about what makes Taiwan's night markets special.",
  "estMinutes": 10,
  "audio": { "tracks": { "text": { "src": "lessons/audio/4-5-text.mp3", "duration": 214.6, "bytes": 1717000 } } },
  "intro": [
    { "kind": "text", "title": "Before you listen", "body": ["Night markets open at dusk and stay busy past midnight. People go for snacks, games and shopping."] },
    { "kind": "vocab", "wordIds": ["b4-5-1", "b4-5-2", "b4-5-3", "b4-5-4"] },
    { "kind": "grammar", "grammarId": "g1" },
    { "kind": "dialogue", "dialogueId": "d1" }
  ],
  "dialogues": [{
    "id": "d1",
    "setting": "Xiao Mei and Dawei are walking to a night market.",
    "speakers": {
      "A": { "name": { "zh": "小美", "pinyin": "Xiǎoměi", "en": "Xiao Mei" }, "side": "left" },
      "B": { "name": { "zh": "大偉", "pinyin": "Dàwěi", "en": "Dawei" }, "side": "right" }
    },
    "lines": [
      {
        "id": "d1-1", "speaker": "A",
        "hanzi": "你喜歡逛夜市嗎？", "pinyin": "Nǐ xǐhuān guàng yèshì ma?", "english": "Do you like going to night markets?",
        "segs": [
          { "h": "你", "p": "nǐ" }, { "h": "喜歡", "p": "xǐhuān" }, { "h": "逛", "p": "guàng" },
          { "h": "夜市", "p": "yèshì", "wordId": "b4-5-1" }, { "h": "嗎", "p": "ma" }, { "h": "？", "p": "" }
        ],
        "audio": { "track": "text", "start": 2.31, "end": 4.9 }
      },
      {
        "id": "d1-2", "speaker": "B",
        "hanzi": "喜歡！不管幾點去，那裡都很熱鬧。", "pinyin": "Xǐhuān! Bùguǎn jǐ diǎn qù, nàlǐ dōu hěn rènào.", "english": "I do! No matter what time you go, it's lively there.",
        "segs": [
          { "h": "喜歡", "p": "xǐhuān" }, { "h": "！", "p": "" },
          { "h": "不管", "p": "bùguǎn", "wordId": "b4-5-9" }, { "h": "幾", "p": "jǐ" }, { "h": "點", "p": "diǎn" },
          { "h": "去", "p": "qù" }, { "h": "，", "p": "" }, { "h": "那裡", "p": "nàlǐ" },
          { "h": "都", "p": "dōu" }, { "h": "很", "p": "hěn" }, { "h": "熱鬧", "p": "rènào" }, { "h": "。", "p": "" }
        ],
        "audio": { "track": "text", "start": 5.4, "end": 9.85 }
      }
    ]
  }],
  "grammar": [{
    "id": "g1",
    "title": { "zh": "不管…都…", "en": "No matter… (all the same)" },
    "pattern": "不管 + question word / A還是B，都 + clause",
    "explanation": ["Use **不管** to say the result is the same under any condition. The second clause nearly always has **都** or **也**."],
    "examples": [{ "hanzi": "不管幾點去，那裡都很熱鬧。", "pinyin": "Bùguǎn jǐ diǎn qù, nàlǐ dōu hěn rènào.", "english": "No matter when you go, it's lively.", "lineRef": "d1-2" }],
    "watchOut": "Don't drop 都: 不管下雨，我去 is incomplete."
  }],
  "steps": [
    {
      "id": "cloze:g1-1", "type": "cloze", "phase": "grammar", "attempt": 0,
      "segs": [{ "h": "不管", "p": "bùguǎn" }, { "h": "天氣", "p": "tiānqì" }, { "h": "怎麼樣", "p": "zěnmeyàng" }, { "h": "，", "p": "" }, { "h": "我", "p": "wǒ" }, { "h": "都", "p": "dōu" }, { "h": "去", "p": "qù" }, { "h": "。", "p": "" }],
      "blank": 5, "options": ["都", "才", "就", "還"], "english": "No matter the weather, I'm going.",
      "explain": "不管 clauses are answered by 都 (or 也)."
    },
    {
      "id": "comprehension:d1-q1", "type": "comprehension", "phase": "dialogue", "attempt": 0,
      "dialogueId": "d1", "question": "When is the night market lively, according to Dawei?",
      "options": ["Only on weekends", "At any hour", "Only after midnight"], "answerIndex": 1, "lineRefs": ["d1-2"]
    }
  ],
  "generate": { "speakLines": 3, "maxExercises": 36 }
}
```

### 1.6 Storage, validation, loading, offline

* **Where:** `public/lessons/<book>-<lesson>.json`, tracks in `public/lessons/audio/<book>-<lesson>-<track>.mp3`. Originals stay in `../sources/audio/` (never shipped). Keeping tracks under `lessons/audio/` is deliberate: the existing service-worker test `isBookFile` regex already matches `/audio/<file>.mp3` anywhere in the path, so tracks are served from the saved-book cache (including Range requests via `partial()`) with **no code change**. Do not put them in `public/audio/` (that folder is word-ID territory, enumerated by `audio/manifest.json`).
* **Build step** `scripts/build-lessons.mjs` (WP-G), run first in `npm run build` (`node scripts/build-lessons.mjs && node scripts/book-packs.mjs && tsc -b && vite build`) and as `npm run lessons`. It validates every lesson file (structural validator imported from `src/lib/lesson/validate.ts`, which is plain TS with no DOM, so Node can import it directly via type stripping; **validate.ts must use erasable syntax only**: no enums, no parameter properties, no path aliases) plus cross-checks that need `words.json` and the audio files:
  * every `wordId` exists in `src/data/words.json`; every `lineRef`, `grammarId`, `dialogueId` resolves; ids unique;
  * `join(segs.h) === hanzi`; segs `p` joined (pinyin syllable count) equals the CJK character count of the chunk (catches pinyin/hanzi misalignment); `segs` required on lines used for cloze/word-order;
  * `ClipRef`: track exists, `0 <= start < end <= duration`, `end - start <= 20`, lines within a dialogue are monotonically ordered, and the file on disk exists with the declared bytes;
  * options contain the answer exactly once; `answerIndex` in range; `blank` index points at a non-punctuation seg;
  * writes `public/lessons/index.json`: `[{ id, book, lesson, title, bytes, audioBytes, hasAudio, steps: <estimate> }]`.
* **Runtime loader** `src/lib/lesson/load.ts`: `loadLessonIndex()` (fetch once, memoized, `[]` on failure), `loadLesson(id)` (fetch `lessons/<id>.json`, run `validateLesson`, throw `LessonLoadError` with `kind: 'offline' | 'missing' | 'invalid'`). The service worker answers from cache when the book is saved; when offline and unsaved the UI shows "Save Book 4 offline to use this lesson without a connection".
* **Offline packs:** `scripts/book-packs.mjs` (WP-G) adds, per book, `lessons/<book>-*.json` and every track `src` referenced by those files to `files`, with the usual md5 revision (so "Saved books pick up changed files automatically" works unchanged). `OfflineChip`/Settings sizes grow by the audio size automatically. `vite.config.ts` `globPatterns` gets `'lessons/index.json'` so the index is in the app shell (the "Guided lesson" button can render offline without a request); lesson JSON and tracks are **not** precached.
* `sw.ts` change (WP-G): extend `isBookFile` to `/\/(audio\/[^/]+\.mp3|hanzi\/[^/]+\.json|lessons\/[^/]+\.json)$/`. `migrateBookFiles` uses the same predicate and needs nothing more.

### 1.7 Content authoring pipeline (WP-H, not shipped)

`scripts/lesson-draft.py` (uses the existing `.work/lessonmode/venv` with pymupdf4llm) extracts a lesson's text/dialogue from `../sources/books/Textbook<N>.pdf` into a draft JSON that a human then corrects. `scripts/lesson-audio.py` transcodes `../sources/audio/課本/B4-L05-1-Text.mp3` (19.9 MB, far too big to ship) to **mono, 24 kHz, CBR 32 kbps** (about 4 KB/s, so a 3-4 minute dialogue is 0.8-1 MB) and finds candidate line boundaries by silence detection (`--min-silence 350ms`) for a human to confirm, writing `{start,end}` into the draft. **`ffmpeg`/`ffprobe` are not installed on this machine**; use PyAV (`pip install av`, bundles FFmpeg) or install ffmpeg. CBR matters: VBR MP3 seeks inaccurately.

---

## 2. UI architecture

### 2.1 Navigation and entry

`App.tsx` `View` gains `{ name: 'guided'; book: number; lesson: number; back: View }`. Like `review`, it renders full-screen without the tab bar. The component is `lazy(() => import('./components/lesson/GuidedLesson'))` wrapped in `<Suspense fallback={<p className="note">Loading…</p>}>`. On finish/exit, `homeKey` is bumped (so Home counts refresh) and the view returns to `back` (the lesson page).

Entry point: `Lesson.tsx` (above "Practice all N words") shows a primary card **"Guided lesson"** when `loadLessonIndex()` lists this `book-lesson`, with the estimate (`~10 min`), a "Completed ✓" badge from `db.lessons`, and a hint "Needs a connection (save Book N offline to use it anywhere)" when offline and the book is not saved. Lessons absent from the index show nothing (not a disabled button). Props change: `Lesson` gets `onGuided(book, lesson)`.

### 2.2 File layout (all new unless marked)

```
src/lib/lesson/
  types.ts  steps.ts          contracts from section 1 (WP-A)
  validate.ts  load.ts  rng.ts  index.ts   (WP-A)
  generate.ts  distract.ts  grade.ts       (WP-B)
  runner.ts  xp.ts                          state machine, XP rules (WP-C)
  clips.ts                                  audio-clip player (WP-D)
  complete.ts  progress.ts(lesson)          persistence, SRS bridge, goal hook (WP-E)
src/components/lesson/
  GuidedLesson.tsx   shell: loading, error, runner wiring, exit dialog          (WP-F1)
  StepFrame.tsx      top bar (✕, progress bar, hearts), body slot, feedback sheet (WP-F1)
  Teach.tsx  DialoguePlayer.tsx  Summary.tsx  OutOfHearts.tsx                   (WP-F1)
  lesson.css         all styles for the folder, imported by GuidedLesson.tsx (each of F1/F2/F3 owns a section marked by comment banners; see 4)
  steps/VocabChoice.tsx MatchPairs.tsx Cloze.tsx WordOrder.tsx ListenPick.tsx
        TranslateChoice.tsx Comprehension.tsx                                   (WP-F2)
  steps/SpeakLine.tsx                                                           (WP-F3)
  steps/common.tsx   StepProps, TileButton, ChoiceList, PlayButton (WP-F2 creates; F3 only imports)
```

Reused unchanged: `Reading`, `Celebration`, `GoalRecap`, `AnimatedBar` (progress bar), `ToneChart`, `ContinueButton`/`AnswerButtons` from `exercises/common.tsx`, `playWord`, the `.choices/.choice` styles. **Not** reused: `Review.tsx` and the `ExerciseProps{card,word,onGrade}` contract, because those are card/Grade-centric; lesson steps use their own contract below. `exercises/*` components are not refactored (no risk to the existing flow).

### 2.3 Step component contract (`steps/common.tsx`)

```ts
export interface StepProps<S extends ExerciseStep = ExerciseStep> {
  step: S
  lesson: LessonFile
  /** Called once when the student commits an answer (Check / tap). */
  onAnswer: (r: { correct: boolean; ms: number; detail?: string }) => void
  /** Lets the shell show the correct answer and explanation in the feedback sheet. */
  feedback: Verdict | null   // set after onAnswer; the step renders its right/wrong states from it
}
```

Each exercise component renders only the question area and calls `onAnswer`; **the shell** owns Check/Continue, the feedback sheet, hearts and sounds. Steps that commit on tap (choices) call `onAnswer` immediately; tile steps (`word-order`, `match-pairs`) expose a Check button through the shell by calling `onReady(answerReady: boolean)` (add to props: `setCheckable: (ready: boolean, check: () => void) => void`). The shell grades with `grade.ts` unless the step supplies a verdict (`speak-line`, `match-pairs`).

### 2.4 Runner state machine (`src/lib/lesson/runner.ts`, pure reducer)

```ts
export type RunPhase = 'teach' | 'practice' | 'out-of-hearts' | 'done'

export interface RunState {
  phase: RunPhase
  plan: PlanStep[]            // immutable, in order
  queue: PlanStep[]           // steps still to show; head is current
  current: PlanStep | null
  status: 'asking' | 'feedback'
  verdict: Verdict | null
  hearts: number              // Infinity when hearts are off
  heartsOff: boolean          // chosen via "continue without hearts" (kills bonus XP)
  total: number               // exercise steps initially + requeued copies
  resolved: number            // exercise steps finished (correctly, or given up)
  progress: number            // 0-1, never decreases
  results: StepResult[]       // one per answered attempt
  xp: number
  startedAt: number
}

export type RunAction =
  | { type: 'CONTINUE' }                                   // teach: next card; feedback: next step
  | { type: 'ANSWER'; result: { correct: boolean; ms: number; verdict: Verdict; heartCost?: 0 | 1 } }
  | { type: 'RESTART_EXERCISES' }                          // from out-of-hearts: hearts = max, queue = exercise steps, regenerated order
  | { type: 'CONTINUE_WITHOUT_HEARTS' }
  | { type: 'SKIP' }                                       // speak-line when the mic is unavailable: resolved, no result, no XP
```

Rules (all unit-tested):

1. `teach` steps are shown in order; `CONTINUE` advances. The first exercise step flips `phase` to `practice`. Teach steps interleaved later (a `intro-vocab` in the middle of the vocab block) are just queue items of teaching type: they never touch hearts, `total` or `progress`.
2. `ANSWER` correct: `xp += xp.correct(step, attempt)`; `resolved++`; status -> `feedback`.
3. `ANSWER` wrong: `hearts -= heartCost` (default 1; `match-pairs` max 1; `speak-line` 0); if `attempt < MAX_RETRIES` (2) append a **copy** `{...step, attempt: attempt+1}` to the **end** of the queue (Duolingo style), with its options/bank reshuffled (`reshuffle(step, rng)` in `generate.ts`, so a position cannot be memorized) and `total++`; otherwise it is given up (`resolved++`, recorded as `gaveUp` in the summary). Hearts reaching 0 with a wrong answer sets `phase: 'out-of-hearts'` *after* the feedback is acknowledged.
4. `progress = max(progress, resolved / total)`.
5. Queue empty and `phase === 'practice'` -> `phase: 'done'`.
6. `SKIP` and `speak-line` failures never requeue and never cost hearts.
7. Constants (`xp.ts`): `HEARTS = 5`, `MAX_RETRIES = 2`, XP per first-try correct 10 (`speak-line` 15), correct on a retry 4, completion bonus 20, flawless (no wrong answers and hearts untouched) +10; a repeat completion on the same local day earns half XP (rounded). `heartsOff` removes both bonuses.

The reducer is pure; side effects (writes, audio, haptics) are done by `GuidedLesson` in `useEffect`/handlers by observing state transitions. No exercise-specific logic in the reducer beyond `type === 'speak-line' | 'match-pairs'` heart costs, which are passed in `heartCost` by the caller via `heartCostFor(step)` in `xp.ts`.

Feedback sheet (`StepFrame`): slides up from the bottom, green "Correct!" or red "Not quite" with the correct answer (`Verdict.expected`, rendered with `Reading` where it is pinyin), `explain` if present, a ▶ replay of the line, and a full-width **Continue** (Enter / Space; reuse `ContinueButton`). Color is never the only signal: ✓ / ✗ glyphs and words.

Exit: ✕ opens a native `<dialog>`-style confirm ("Leave? Your answers so far are saved, but this lesson won't be marked complete."). Leaving after any answer goes to `Summary` in "partial" mode (so a day completed by those answers can celebrate); before any answer it returns directly. There is no mid-run resume in v1.

### 2.5 Audio-clip player: one sprite MP3 per track (`src/lib/lesson/clips.ts`)

**Recommendation: one CBR mono MP3 per track with `{start,end}` offsets.** Reasons:

1. **The source is already one file per section** (`B4-L05-1-Text.mp3`). Splitting into 30-60 per-line files means a cut/encode step that a human must re-verify for every lesson; offsets are just numbers in the JSON that can be corrected in place without re-encoding.
2. **PWA cost.** Per-line files cost the same audio bytes plus per-file overhead (headers, 30-60 separate requests, 30-60 Cache Storage entries, and `books.json` growing by 30-60 entries per lesson, each one written to the `MEDIA_INDEX` and re-checked at every start). One file is one request, one cache entry, one md5. At 32 kbps mono a track is about 0.8-1.5 MB; with ~60 lessons that is roughly 50-90 MB across the five books if all get audio, i.e. 10-18 MB per book, which is the same order as the existing per-book packs (1-4 MB for word audio) and clearly bounded by what we choose to record. The 19.9 MB source files must never ship.
3. One decoder, one `HTMLAudioElement`, no gap between consecutive lines when auto-playing a whole dialogue (natural pauses preserved).
4. The service worker already answers `Range` requests from the cache (`partial()`), which iOS Safari requires for media; a single file lets that path stay hot.

Costs and mitigations: first play needs the whole file or a Range-capable server (Cloudflare static assets support Range); CBR avoids VBR seek drift; MP3 frame size makes boundaries accurate to ~26 ms, so authors leave 80 ms padding; iOS ignores `currentTime` writes before `loadedmetadata`, so the player awaits it.

API:

```ts
export interface ClipPlayer {
  /** Resolves 'clip' when the span played to its end, 'tts' when TTS was used, 'stopped' if interrupted. */
  play(ref: ClipRef | undefined, fallbackText: string, opts?: { rate?: number }): Promise<'clip' | 'tts' | 'stopped'>
  /** Play a list of spans in order (dialogue "play all"), reporting which one is active. */
  playSequence(items: { ref?: ClipRef; text: string }[], onIndex: (i: number) => void): Promise<void>
  stop(): void
  preload(lesson: LessonFile): void   // sets audio.preload='auto' on the track(s); called on lesson open
}
export function getClipPlayer(lesson: LessonFile): ClipPlayer
```

Implementation notes (WP-D): one shared `Audio` element per `src`; `play()` sets `currentTime = start`, calls `play()`, and ends the span with a 25 ms `setInterval` check against `end` (the `timeupdate` event is too coarse, ~250 ms) plus `ended`/`pause`/`error` safety; `playbackRate` 0.75 for the "slow" button (`preservesPitch = true`); any call stops the previous span. If the track's `error` fires or `play()` rejects, or the `ref`/track is missing, the player calls a new `speakTextAsync(text): Promise<void>` (WP-D adds it to `audio.ts`, a promise wrapper over the existing `speakText` settings: voice, rate 0.85) so a dialogue still plays line by line using TTS. `stopAudio()` in `audio.ts` also calls a registered stop hook (`registerStopHook(fn)`), so recording in `SpeakLine` silences clips with the call `Speak.tsx` already makes. `tts` on a line overrides the text sent to the synthesizer. For lessons without any `audio`, the UI quietly shows a small "Computer voice" label on the player (a11y: text, not just an icon).

### 2.6 Accessibility and mobile layout

* Layout: `.guided` is a flex column using `min-height: 100dvh`; top bar (✕, progress, hearts) is sticky; the feedback sheet and Check/Continue button are bottom-fixed with `padding-bottom: max(12px, env(safe-area-inset-bottom))` so they sit in thumb reach and clear the iPhone home indicator. No text inputs in v1, so the on-screen keyboard never covers the sheet. Touch targets >= 48 px; tiles wrap in a flex row; works from 320 px.
* Progress: `role="progressbar"` with `aria-valuenow`; hearts: one element with `aria-label="3 of 5 hearts"` and a live announcement ("You lost a heart, 2 left") in a visually hidden `role="status"`.
* Keyboard (desktop and switch users): choices on keys 1-4 (as `Choice.tsx`); tiles are real `<button>`s, Space/Enter moves a tile between bank and answer, Backspace returns the last tile, Enter on the Check button grades; Enter/Space continues from the feedback sheet; Escape opens the exit confirm. Match-pairs works as two lists of buttons with `aria-pressed`.
* Screen readers: the feedback sheet is `role="status"` (polite), moved focus goes to the Continue button; hanzi spans carry `lang="zh-TW"` (as elsewhere); the answer row in word-order is an `aria-live="polite"` list ("Placed: 你 喜歡 …"). Listening steps have a visible text alternative button "Show text" (available after answering, or after 2 replays) so deaf and hard-of-hearing students are not blocked; this answer is recorded as `hintsUsed` and counts as wrong for the step's XP only (not hearts).
* Motion: respect `prefers-reduced-motion` (no sheet slide, no heart shake; the existing `Celebration` already handles it). No audio auto-play without a prior tap: the first step per session shows a "Tap to start" because browsers block it; `settings.autoplay` governs later auto-play like elsewhere. Pinyin/zhuyin/tone colors honor settings through `Reading`; in listening steps readings are hidden until the answer so they do not give it away.
* Dark mode and fonts: only existing CSS variables from `index.css` (no new hard-coded colors); `font-family` for hanzi comes from the existing `[lang="zh-TW"]` rules.

---

## 3. Integration

### 3.1 Completion, XP, streak, daily goal (`src/lib/lesson/complete.ts`, WP-E)

* `DayRecord` gets `xp?: number` (optional, no index, no Dexie migration; old records read as 0; `backup.ts` already copies `days` whole, so XP survives backup/restore). `progress.ts` gains `recordLessonAnswer(kind: 'lesson' | 'speaking', n, xp, now?)` that updates `day.answers[kind]` and `day.xp` in one transaction (same shape as `recordAnswer`). **The key `lesson` is not in `EXERCISES`**, so `exerciseProgress`, `done` and the Home exercise tiles are unaffected, while `goalStatus` already sums every key of `answers`, so lesson answers count toward the "daily number of answers".
* What counts as an answer: each graded attempt (including retries) that is **not** rated through `rate()`. `vocab-choice` attempts that `rate()` handled are already counted by it (`rate` calls `recordAnswer`), so they must not be added again. `speak-line` attempts count under `speaking`, which advances the "Speaking or Writing" requirement (10 answers); intro/teach steps count for nothing. A finished lesson does **not** call `recordFinished`, so a lesson alone never satisfies the recall rule unless it has 10 speak answers; this is intended (the rule exists to force production).
* Streak/goal check: do not interrupt mid-lesson. Call `checkDayComplete()` once when the run reaches `done` (or on partial exit) and, if it returns a `Completion`, `Summary` renders the existing `<Celebration>` on top of the lesson-complete screen, then `<GoalRecap progress={await dailyProgress()} />`. Also call `syncNotifications()` after, exactly as `Review.tsx` does.
* `Summary` content: accuracy (first-try correct / graded steps), XP earned (with the breakdown), hearts left, time, words practiced, list of steps given up ("Review these"), buttons **Done** (-> lesson page) and **Practice these words** (starts `lessonPractice` for the missed words; reuses `onStart`).
* Lesson record: `db.lessons` row `LessonProgress { lessonId: string; completedAt: Date; runs: number; bestAccuracy: number; xpTotal: number; lastAccuracy: number; missed: Record<string, number> }` written once per finished run (partial exits do not mark completion). `Lesson.tsx` and the Home lesson list read it to show a "Guided ✓" badge.

### 3.2 SRS (`src/lib/lesson/complete.ts`, `srsBridge`)

Only `vocab-choice` feeds scheduling, on the **first attempt of a step only**, onto existing card kinds (no new skills, so `Skill`, `exerciseOf`, `daysFromReviews`, `weakCards` and the notification digest need no change):

| mode | card id |
|---|---|
| `hanzi-pinyin`, `audio-pinyin` | `${w}:pinyin` |
| `hanzi-meaning`, `audio-meaning` | `${w}:meaning` |
| `meaning-hanzi` | `${w}:recall` |
| `audio-hanzi` | `${w}:listening` |

where `w = word.repeatOf ?? word.id`. Rule: if the card does not exist, create it with `newCard(w, skill, now)` and rate it; if it exists and is due (`due <= now`), rate it; if it exists and is not due, rate it only when wrong (`Again`; a lapse is informative) and never early-credit a right answer. Grade: `gradeChoice(correct, ms)`. This reuses `rate()` untouched, which also writes the `reviews` log, `days.answers` and keeps `daysFromReviews` backups correct. Retry attempts and `match-pairs` are never rated. Because lesson-rated cards are created outside `introduceFlashcards`, they do not consume `newPerDay`; this is acceptable (a student who finishes a guided lesson has already been taught those words).

Sentence-level SRS (dialogue lines as cards) is **deferred**. If wanted later it needs `Skill` extended (`'sentence'`), `StudyCard.wordId` generalized or a `sentenceId` field, a Dexie `version(4)` with index additions, and changes in `exerciseOf`, `introduceFlashcards`, `daysFromReviews`, and the `Home` exercise list. Out of scope.

### 3.3 Dexie and backup

* `src/lib/db.ts` (WP-E):

```ts
export interface LessonProgress { lessonId: string; completedAt: Date; runs: number; bestAccuracy: number; lastAccuracy: number; xpTotal: number; missed: Record<string, number> }
// type: lessons: EntityTable<LessonProgress, 'lessonId'>
db.version(3).stores({ lessons: 'lessonId, completedAt' })   // no .upgrade(): a new, empty table
```
  Versions 1 and 2 stay untouched; Dexie only needs the delta. `sw.ts` imports `db` for reminders and is unaffected (it never opens `lessons`).
* `src/lib/backup.ts` (WP-E): `BACKUP_FORMAT = 3`; `Backup.lessons: LessonProgress[]`; `createBackup` adds `db.lessons.toArray()`; `parseBackup` accepts `lessons` as optional (missing -> `[]`; dates revived with `toDate`; malformed rows dropped), summary gets `lessons` count; `restoreBackup` adds `db.lessons` to the transaction table list and to `clear()`/`bulkPut`. Format 1/2 files still restore (lessons cleared, as everything else is replaced). Format 3 files opened by an old app version are refused by the existing "newer version" check, which is the intended behavior. `DayRecord.xp` and `settings.lessonHearts` are carried by existing spread logic. Add tests for: round trip with lessons, format-2 file without `lessons`, and a damaged lesson row.
* `settings.ts` (WP-E): `lessonHearts: boolean` (default `true`); a toggle row in `SettingsView.tsx` is a **separate micro-task owned by WP-E** (single line).

---

## 4. Work breakdown

Rules: a file has exactly one owner. Anything not listed is read-only for everyone. Package boundaries follow the pure-library vs UI split so UI agents can work against the types and fixtures, not the implementations. **WP-A must land first** (it is small); then B-H run in parallel.

| WP | Owner of (exact files) | Depends on | Delivers |
|---|---|---|---|
| **A: Contract & loader** | `src/lib/lesson/types.ts`, `steps.ts`, `validate.ts`, `load.ts`, `rng.ts`, `index.ts`; `src/lib/lesson/__fixtures__/mini.json` (a 2-line dialogue, 1 grammar note, 6 words from Book 4 L5, with audio refs to a dummy track name) and `mini.noaudio.json`; `validate.test.ts`, `rng.test.ts` | none | Section 1 types verbatim; `validateLesson(x): { ok: true, lesson } \| { ok: false, errors: string[] }` (structure only); `loadLessonIndex`, `loadLesson`; `mulberry32(seed)`, `shuffle(rng, xs)`, `hashSeed(...)`. Must be erasable-syntax TS (Node-runnable). |
| **B: Generators & grading** | `src/lib/lesson/generate.ts`, `distract.ts`, `grade.ts`, `generate.test.ts`, `distract.test.ts`, `grade.test.ts` | A | `buildPlan`, `reshuffle`, `hanziOptions`, `clozeOptions`, `lineDistractors`, `buildBank`, `normalizeZh`, `gradeStep`; does **not** edit `distractors.ts` (imports `displayPinyin`, `pinyinOptions`, `meaningOptions`). |
| **C: Runner & XP** | `src/lib/lesson/runner.ts`, `xp.ts`, `runner.test.ts`, `xp.test.ts` | A | Reducer + constants from 2.4; `initRun(plan, {hearts})`, `heartCostFor`, `xpFor`. |
| **D: Audio clips** | `src/lib/lesson/clips.ts`, `clips.test.ts`; **edits** `src/lib/audio.ts` (add `speakTextAsync`, `registerStopHook`, call hooks from `stopAudio`; no other change) | A | Section 2.5 API. Tests with a fake `Audio`/timers. |
| **E: Persistence & goal hook** | **edits** `src/lib/db.ts`, `src/lib/backup.ts`, `src/lib/backup.test.ts`, `src/lib/progress.ts`, `src/lib/settings.ts`, `src/components/SettingsView.tsx` (one toggle only); **creates** `src/lib/lesson/complete.ts`, `complete.test.ts` | A | v3 table, backup format 3, `recordLessonAnswer`, `finishLesson(run, lesson)`, `srsBridge(step, result)`, `getLessonProgress`, `useLessonProgress`. |
| **F1: UI shell & teaching screens** | **edits** `src/App.tsx`, `src/components/Lesson.tsx`; **creates** `src/components/lesson/GuidedLesson.tsx`, `StepFrame.tsx`, `Teach.tsx`, `DialoguePlayer.tsx`, `Summary.tsx`, `OutOfHearts.tsx`, `lesson.css`; **edits** `src/index.css` is forbidden (all styles go to `lesson.css`) | A (types), C (reducer API), D (player API) -- may start with stubs generated from the signatures in this doc | The view wiring, entry button, runner integration, exit dialog, feedback sheet, celebration hookup. Defines `steps/common.tsx`'s `StepProps` *by importing it* from F2, so F2 must publish `common.tsx` first (see order below). |
| **F2: Exercise step components** | `src/components/lesson/steps/common.tsx`, `VocabChoice.tsx`, `MatchPairs.tsx`, `Cloze.tsx`, `WordOrder.tsx`, `ListenPick.tsx`, `TranslateChoice.tsx`, `Comprehension.tsx`, `steps.css` (imported by `common.tsx`) | A; B for `gradeStep` | The seven steps with keyboard/a11y per 2.6, rendering from `mini.json`-derived steps. |
| **F3: Speak-line step** | `src/components/lesson/steps/SpeakLine.tsx`, `speak.css` | A, F2's `common.tsx` | Sentence recorder reusing `Recorder`, `analyzeLearner`, `ToneChart`, `gradeSpeaking`; mic-unavailable skip path. |
| **G: Build, packs, offline** | `scripts/build-lessons.mjs`, `scripts/book-packs.mjs` (edit), `src/sw.ts` (edit `isBookFile` only), `vite.config.ts` (add `'lessons/index.json'` glob), `package.json` (scripts: `lessons`, prepend to `build`; **WP-G is the only package that edits package.json**), `scripts/lessons.test.mjs` | A (validator) | Validation + `index.json` + pack inclusion. A CI-friendly `npm run lessons` exit code. |
| **H: Content, B4 L5** | `scripts/lesson-draft.py`, `scripts/lesson-audio.py`, `public/lessons/4-5.json`, `public/lessons/audio/4-5-text.mp3` | A (schema), G (validator to check against) | The real lesson: transcoded track, line ranges verified by ear, 3-5 authored comprehension questions, grammar notes and 4+ authored drills. Also documents the authoring steps for other lessons in a comment header of `lesson-draft.py` (no new `.md`). |
| **I: Smoke & docs** | `.work/lesson-mode.mjs` (at `TCTrainer/.work/`), README "Guided lessons" section and layout lines (`README.md` edit) | all | End-to-end script and docs, last. |

Order: A -> {B, C, D, E, G} in parallel -> F2 publishes `common.tsx` early (day 1) -> {F1, F3} -> H (can begin transcoding at once; JSON finalization after G) -> I.

Merge-conflict check: only WP-E touches `db.ts/backup.ts/progress.ts/settings.ts/SettingsView.tsx`; only F1 touches `App.tsx/Lesson.tsx`; only D touches `audio.ts`; only G touches `sw.ts/vite.config.ts/package.json/book-packs.mjs`; styles are split in `lesson.css` (F1), `steps.css` (F2), `speak.css` (F3). `index.css` is not edited by anyone.

### 4.1 Test plan

**Vitest (pure, `npm test`):**

* A: validator accepts `mini.json`; rejects each of: duplicate ids, unknown `lineRef`, `join(segs.h) !== hanzi`, bad `ClipRef` (`end <= start`), `answerIndex` out of range, `blank` on punctuation; `rng` determinism.
* B: `buildPlan(mini)` with fixed seed produces the expected step-type sequence (snapshot of types only), never two equal types in a row, respects `maxExercises`, produces no `cloze` for lines without `segs`, produces the vocab block for a lesson file with empty dialogues/grammar; every `vocab-choice` has the answer exactly once among 4 unique options; `hanziOptions` never returns the answer's own `hanzi`; `normalizeZh` matches `voice.ts` normalization (台/臺, punctuation); `gradeStep` truth tables per type (word-order: exact, `accept`, near-miss, extra tile; match-pairs: 2 mistakes passes, 3 fails; speak: `Again` fails, undefined -> needs self-report, 0.6 ratio threshold); `reshuffle` keeps the answer and changes order.
* C: reducer scenarios: all-correct run (hearts 5, xp = 10 x n + 30, phase `done`); a wrong answer requeues at the end exactly once per attempt and gives up after 2; hearts hit 0 -> `out-of-hearts`, `RESTART_EXERCISES` refills, `CONTINUE_WITHOUT_HEARTS` zeros bonuses; `speak-line` wrong costs no heart and does not requeue; `progress` is monotonic; `SKIP`; teach steps do not change `total`.
* D: fake `Audio`: span plays from `start` and stops at `end` (fake timers), missing ref -> `speakTextAsync` called, `error` event -> falls back, `stop()` resolves `'stopped'`, `playSequence` calls `onIndex` in order, `stopAudio()` invokes the hook.
* E: `fake-indexeddb` (check whether already a devDependency; if not, mirror how `progress.test.ts`/`backup.test.ts` set up Dexie): v2 database upgrades to v3 with data intact; `recordLessonAnswer` updates `answers.lesson` and `xp` without affecting `exerciseProgress`; `srsBridge` creates/rates/skips per the table (not due + right -> untouched; not due + wrong -> `Again`; retry attempt -> untouched); backup round trip incl. lessons and format-2 compatibility; a day with only lesson answers reaches `goalStatus.answers.ok` at the goal count but not `recall.ok`.
* G: `scripts/lessons.test.mjs` runs the validator CLI against `__fixtures__` and a deliberately broken copy (non-zero exit), and asserts `book-packs.mjs` output for a temp tree includes lesson JSON and track with md5.

**Playwright-style smoke** `.work/lesson-mode.mjs` (puppeteer-core + system Chrome, 390x844 mobile viewport, against `npm run preview` on `http://[::1]:4173`, same helpers as `.work/goal.mjs` / `complete.mjs`: `clickText`, `text`, `wait`, error collector). Steps: open Book 4 Lesson 5 page -> assert "Guided lesson" card -> start -> walk intro cards and the dialogue (assert a `lang="zh-TW"` line and the player's "Computer voice" label if no track; with the real track assert `audio.currentTime` advances and pauses within 150 ms of `end`) -> answer every step by reading the DOM (choices: click the option whose text matches the `data-answer` attribute that **F2 must put on the correct option when `?e2e=1`**; word-order: click tiles in the answer order exposed the same way) -> deliberately miss two steps and assert hearts 5 -> 3, the retry appears later with the same `data-step-id` and `data-attempt="1"`, then lose all hearts on a throwaway run to see **Out of hearts**; finish -> assert Summary shows XP and accuracy, `indexedDB` `lessons` row exists, `days` row has `answers.lesson > 0` and `xp > 0`; seed a day one answer short of the goal to see the existing Celebration appear on the summary; reload offline (`page.setOfflineMode(true)`) after "Save offline" for Book 4 to confirm the lesson loads from cache; screenshot each step type to `shots/lesson-*.png`; fail on any `pageerror`/console error. Emulate `prefers-reduced-motion` in a second pass. (`?e2e=1` exposes `data-*` hooks only; it changes no behavior and is stripped from production by `import.meta.env.DEV` or kept inert; F2 decides, default: attributes always present but empty unless `e2e` is in the URL.)

Acceptance for the feature: `npm test`, `npm run lint`, `npm run build` (which now runs the lesson validator) all green; smoke script exits 0; main-bundle growth under 3 KB gzip (lazy chunk carries the rest); Book 4 pack size reported in Settings grows by the track size only.

---

## 5. Open questions (non-blocking; defaults chosen)

1. *Copyright of textbook text and audio.* The lesson JSON and audio embed the book's content in a publicly deployed Worker. Default: proceed (the app is already deployed from this repo with class material); say so if the deployment must be access-restricted.
2. *Sentence tone checking.* `analyzeLearner` has only been tuned on words. Default: treat it as a coach (0.6 pass threshold, never costs hearts). A WP-H follow-up can measure it on the book's own recordings by running `analyzeSamples` over each dialogue line.

No other blocking questions.
