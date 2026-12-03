# Guided-lesson writing practice and cross-run mastery (design)

Written by a design agent on 2026-10-31 against the code after commit a1a505b. Defaults for the owner decisions at the end were chosen by the manager under the standing "keep going unless only the owner can decide" rule and are easy to change. Not built yet.

## Facts from the code
- Existing Writing exercise (`components/exercises/Write.tsx`): hanzi-writer quiz, `showCharacter:false`, outline only when tracing, `showHintAfterMisses:3`; stroke JSON loaded lazily from `public/hanzi/<char>.json`; SRS stage machine `try` (5 tries) -> `guided` -> `blind` kept in `StudyCard.tries/struggle/guidedLeft` and advanced by `rate()` via `writingProgress`.
- Runner is a pure reducer: `ANSWER` requeues wrong steps and costs a heart; `SKIP` exists only for speak-line; XP via `xpFor` with repeat taper and quiet cap.
- Guided lessons currently rate SRS only for `vocab-choice` (`rateVocabAttempt`, only when the card is due or the answer was wrong).
- Stroke coverage: the 50 lessons use 1,662 study words and 1,139 distinct characters. Three characters have no stroke JSON: 嚐 (b4-5-19, b5-7-1), 溼 (b5-2-22), 遶 (b5-5-48) (variants 嘗, 繞 exist; 濕 does not). Words are mostly 1-2 characters (326 / 1,091 / 184 / 52 / 9 for 1 / 2 / 3 / 4 / 5+).

## A. Writing step
- **Revised (whole-word reps, after owner feedback):** the step is now `write-word` (one per WORD): `{ type:'write-word', wordId, chars:string[], reps:5 }`, id `write-word:${wordId}`. Each rep writes the word's characters in order (own guide square each), then the next rep starts again at character 1; progress dots are per word rep. Budget: a word of up to 4 writeable characters is written whole (longer words: their 2 weakest), all of its characters count against the 4-character budget, the last word may overshoot but a run never exceeds 6 characters. Runner `partial` = `{ stepId, rep, ci, reps: WriteRep[][] }` (reps per character; position derives from the counts). XP, profile attempts, mastery evidence and results stay per character; the card is rated once per word. Only help the learner asks for ("Show me" / "Show next stroke") marks a rep `assisted`; the automatic opening demo of rep 1 no longer does (it made a clean run read "4 of 5 unassisted" and rate Again/Hard). Saved runs with `write-char` steps are converted on load (resume.ts).
- **Revised again (2026-12-03, owner: "Users should write the entirety of what the pinyin dictates"):** a selected word is always written whole: every CJK character of `writtenForm`, in order, repeats included (`謝謝` = chars `['謝','謝']`, two positions per rep) and characters another word of the run already has (`結婚了` after `畢業了` still writes `了`). No "2 weakest" cut and no per-run dedupe; the ranking still decides WHICH words. Budget counts the written positions; a word over 6 characters (臺灣歷史博物館 7, 紅樹林自然保留區 8, 臺灣原住民族文化園區 10) is only ever the run's single word and gets 3 reps instead of 5 (max 30 writes, as a 6-character run). Runner results are per position; XP is paid once per character; the profile gets every write (謝謝: 10 attempts) and mastery evidence once per character per step (`groupWritesByChar`); the word card needs every position finished and takes the worst. Characters without stroke data in hanzi-writer-data (`嚐`, `溼`, `遶`; the data has only the variants 嘗/濕/繞, which are not substituted) are shown filled in (`WriteStep.form` + `fixed`, `writeSlots`) with a note. Details: `lib/lesson/writeSelect.ts` header.
- Original design (kept for history): new step `write-char` (one per character): `{ type:'write-char', wordId, char, reps:5 }`, id `write-char:${wordId}:${char}`. New plan block `'write'`; default flow `['vocab','write','dialogue','grammar','speak']`. Write steps are never trimmed and don't count against `maxExercises`.
- Budget: at most 4 characters per run (about 20 reps, about 3 minutes), chosen by need: (1) characters of newly introduced words, (2) lowest character-writing level then most missed, (3) least recently written. Dedupe by character; a multi-character word contributes at most its 2 weakest characters per run; skip characters at char-level 3 written within 14 days; never pick words whose characters lack stroke data.
- Five-rep flow per character with the guide outline ALWAYS shown (no blind reps): rep 1 animated demo then traced outline; reps 2-3 outline with a hint after 2 misses; reps 4-5 outline with less hand-holding. A rep is complete when every stroke is drawn correctly (hanzi-writer only accepts correct strokes). Record `{mistakes, assisted}` per rep. Leniency 1.0, or 1.2 for coarse pointers / narrow boxes. A free "Show me" button animates the character and marks the rep assisted (tracked, no cost).
- A character is qualified when >= 3 of its 5 reps were unassisted and mean mistakes per stroke <= 1. Unqualified characters still finish with feedback but earn no mastery or XP and come back sooner.
- Skip: "I can't write right now" resolves the step with no XP, no mastery and no SRS, no requeue; after one skip it offers "Skip the rest of the writing". Setting "Writing practice in guided lessons" (default on). Hearts: no cost, never requeued. XP: 6 per qualified character, once per character per local day, subject to the existing repeat discount and quiet cap; writing steps don't break "flawless" and are excluded from accuracy (add a separate `writing: {done, qualified, skipped}` summary).
- SRS: rate the word's writing card once per word per run (not per rep), via a new `rateWritingAttempt` with `gradeWriting({... tracing:true})` capped at Good; only when the card is due or the grade is Again; stageless (a new `rate()` option so guided outline writing doesn't advance the try/guided/blind stages). Only rate a multi-character word when all its selected characters finished.
- Accessibility: canvas `role="img"` with label, polite live region ("Stroke 3 of 14 correct"), keyboard / screen-reader users get the skip plus a "Show next stroke" button (no mastery credit); square box `min(clientWidth, 300)` with `touch-action:none`.
- Offline stroke data: fix the three gap characters (add them from hanzi-writer-data in `book-packs.mjs` or allowlist with a visible "not checked" fallback); a vitest fails if any character in `words.json` lacks a `public/hanzi` file and isn't allowlisted; generate `src/data/strokeChars.json` (about 5 KB) for the planner; extract `loadStrokes`/`css()` from `Write.tsx` into `components/exercises/hanziWriter.ts`.
- Resume: add `RunState.partial?: { stepId, rep, reps:{mistakes,assisted}[] }` and a `WRITE_REP` action so a resumed run restarts at the saved rep. Coordinate with the resume schema (versioned saved-run state).
- E2E: drive hanzi-writer with puppeteer mouse events using each stroke's `medians` (hanzi-writer's transform: scale `(size - 2*padding)/1024`, flip y) over the `.write-box` rect, no production test hook. Cover a 1-stroke and a 2-stroke character: five reps complete, skip works, resume at rep 3, Dexie has the mastery row.

## B. Mastery ladder
Per-word levels earned across runs:
| Level | Name | Evidence |
|---|---|---|
| 0 | New | not yet introduced |
| 1 | Seen | intro card shown or run completed |
| 2 | Recognised | first-try correct in a recognition exercise (hanzi/audio -> meaning/pinyin, listen-pick) |
| 3 | Recalled | first-try correct in a recall exercise (meaning/audio -> hanzi, cloze, word-order, translate-choice) |
| 4 | Written | all selected characters qualified (char-level >= 2); unwriteable words use a third distinct-day recall |
| 5 | Mastered | level 4 plus another first-try recall on a later day, or FSRS interval >= 21 days |
Per-character writing levels: 0 untouched, 1 traced with assists, 2 qualified, 3 fluent (qualified on 2 more distinct days).
- Anti-farming: at most one level gain per word per local day (first encounter may go 0 -> 2). A full ladder needs at least 4-5 distinct days, so repeat runs feel like progress without being farmable.
- No punitive loss: levels never drop. Derived `needsRefresh` (retrievability < 0.8) shows a neutral "Ready for a refresh" chip and raises selection weight.
- FSRS stays the only scheduler; mastery is a write-only evidence ledger via `recordEvidence(wordId, tier, correct, now)` called from the guided-lesson answer path, the write step and `srs.rate()` (so standalone reviews count too).
- Drives later runs: word weight `1 + (5 - level) * 0.6` (+1 needsRefresh, +1 recently missed); level >= 3 skips the intro card; low levels get recognition modes, level >= 2 recall modes, level >= 4 fewer repeats and more cloze / word-order / speak. Planner takes `PlanContext.mastery`; share this input with the variety work.
- Data: Dexie v6 table `mastery: 'key, kind, level'` (`w:<wordId>` / `c:<char>`), backfilled from cards (any card past New -> 1; pinyin/meaning Review -> 2; recall/listening Review -> 3; writing card tries >= 5 and guidedLeft = 0 -> 4; scheduled_days >= 21 -> 5; missed only sets weight; lastGainDay = migration day). Include in backups; rebuild by backfill when absent.
- Derived percentages: word score `level/5`; lesson mastery = mean over its study words (non-repeat); chapter/book = word-weighted means; "Mastered" badge at >= 85% with >= 80% of words at level >= 4.
- Display: lesson card ring/bar ("Mastery 62%"), Home guided panel suggestion ("Strengthen Lesson 3, 40% mastered"), Progress screen words-by-level histogram and per-book mastery, run summary ("3 words moved up: 嘗 is now Written"). Copy: informational only; no shaming or loss framing, no urgency, no leaderboards, "Ready for a refresh" never "overdue".

## C. Work packages (sequence behind resume/variety)
1. Mastery core: `lib/mastery.ts`, `db.ts` v6 + backfill, `backup.ts`, `srs.ts` hook (after v5 lands).
2. Planner and runner: step types, validate, generate (selection in `writeSelect.ts`), grade, xp, runner.
3. Writing UI: `hanziWriter.ts` extraction, `WriteChar.tsx`, `GuidedLesson.tsx` switch and `onAnswer`, `rateWord.ts`, `Summary.tsx`, setting.
4. Mastery display: `MasteryBadge.tsx`; `Lesson.tsx`, `StudyCarousel.tsx`, `ProgressView`, `Summary.tsx`.
5. Stroke gap: `book-packs.mjs`, `strokeChars.json`, coverage test (independent).
6. E2E: stroke-driving helper and suites (last).
Risks: merge conflicts in `runner.ts` / `generate.ts` / `GuidedLesson.tsx` (sequence behind resume/variety); hanzi-writer touch behaviour differs from headless Chromium (needs a real-phone pass); a 4-character budget may still feel long (make it a setting); stageless `rate()` is a subtle change to a shared function.

## Decisions (defaults chosen)
1. Run budget: 4 characters per run, a setting later. Default accepted.
2. Qualified standard: 3 of 5 reps unassisted. All 5 reps must still be completed to finish the character. Default accepted.
3. Placement and default: after the vocabulary block, on by default, with a settings toggle and a skip. Default accepted.
4. SRS coupling: a guided write rates the writing card once per word per run, capped at Good, without advancing the standalone try/guided/blind stages. Default accepted.
5. One mastery gain per word per day; Mastered needs a later-day recall or a 21-day FSRS interval. Default accepted.
