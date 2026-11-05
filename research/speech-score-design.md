# Speech passing score with partial credit: design (2026-11-05)

Owner request: a passing-score calculator for speaking where the words count 60% and the tones 40%, Taiwan Mandarin sound mergers always count as correct, and a learner who gets the words right but some tones wrong gets partial credit instead of a hard fail. Built so that a Whisper-style engine (see `whisper-options.md`) can replace the word source later without touching the calculator.

Status: implemented and unit-tested. Nothing here was run on a real iPhone or with a real microphone (the browser suites use a fake microphone and a scripted fake recogniser, see section 8). The numbers below (weights, pass mark, partial band) are the owner's to tune; each lives in one constant.

## 1. Where things live

| File | Role |
| --- | --- |
| `app/src/lib/speech/score.ts` | The calculator and every constant. Pure: no DOM, no React, no browser speech API, no ts-fsrs. Also the mappings to FSRS rating, XP and mastery, and the wording helpers for the screens. |
| `app/src/lib/speech/adapt.ts` | The only code that knows today's engines: turns the character check (`speechMatch.ts`) and the tone check (`tones/classify.ts`) into calculator input. A new word engine replaces `syllablesFromChars`. |
| `app/src/lib/tones/classify.ts` | Now also returns `over` per syllable (how far beyond the accepted margin the expected tone fitted), which is what separates a *close* tone from a *wrong* one. |
| `components/SpeechResult.tsx` | Shows `Score 78 · Pass` and `Words 85 · Tones 68`. |
| `components/exercises/Speak.tsx`, `components/lesson/steps/SpeakLine.tsx` | Use the score instead of the old binary decisions. |
| `lib/lesson/grade.ts`, `xp.ts`, `runner.ts` | The guided lesson's verdict, XP and (non-)hearts for a scored speak step. |
| `lib/srs.ts` | `rate(..., { partialCredit })`: a partly credited answer is scheduled but is not mastery evidence. |

## 2. Inputs

```ts
computeSpeechScore({
  syllables: [{
    target: 'shì',                   // the pinyin syllable to say; tone marks/digits ignored for the word part
    heard?: 'si' | null,             // undefined = words not checked; null = checked, nothing matching heard
    wordConfidence?: 0.83 | null,    // engine confidence 0-1 for the heard syllable, if it has one
    nearHomophone?: boolean,         // engine/vocabulary says the heard syllable is a near-homophone (not a merger)
    toneVerdict?: 'right' | 'close' | 'wrong' | 'unchecked',   // undefined = unchecked
  }],
  weights?: { word: 0.6, tone: 0.4 },   // renormalised if they do not sum to 1
  passScore?: 70,
})
```

Output: `{ score (0-100 integer), wordScore, toneScore (0-100 or null), used: 'both'|'words'|'tones'|'none', passed, band: 'great'|'good'|'close'|'keep-trying', perSyllable[], explanation }`. `perSyllable` keeps, per syllable, the word credit (0, 0.5, 1 or null), how it was decided (`match`, `final`, `close`, `miss`), the tone credit and the tone verdict, so a screen can show per-syllable marks.

## 3. Formulas

```
word credit per syllable   1    initial and final match after merger folding (tone is NOT part of the word check)
                           0.5  only the final matches, or a flagged near-homophone, or a match with engine confidence < 0.4
                           0    otherwise (including heard = null)
tone credit per syllable   right 1, close 0.5, wrong 0, unchecked: left out
words = mean of the word credits that exist      tones = mean of the tone credits that exist
score = round(100 x (0.6 x words + 0.4 x tones))            used = 'both'
score = round(100 x words)  used = 'words'    (tones unchecked: neutral tones only, no clear voice, tone analysis failed)
score = round(100 x tones)  used = 'tones'    (word check off, unsupported, refused, or nothing recognised)
nothing checked             used = 'none', score 0: the caller falls back to self-report exactly as before
```

The parts are rounded to integers for display (`wordScore`, `toneScore`), but the score is computed from the unrounded means, so `0.6 x 76 + 0.4 x 68 = 72.8` shows as 73. Rounding is half up.

### Sound mergers (always the same sound)

Applied to the initial and final of a toneless syllable (`foldSyllable`): zh = z, ch = c, sh = s, n = l = r (initial); -eng = -en, -ing = -in (final). Nothing else is folded. So `shi/si`, `zhong/zong`, `jing/jin`, `feng/fen`, `li/ni` (and `ri/li/ni`) are full word matches, and `ba/pa`, `gan/gang`, `ka/ga`, `ji/qi` are not. `y-` and `w-` spellings are mapped back to the vowel they stand for (`yin` and `in` share a final) so a final-only match can be told for zero-initial syllables.

Judgement call: `lib/speechMatch.ts looseSound()` (used to match *characters*) already merged zh/ch/sh and eng/ing, but **not** n/l/r. The owner list included n/l/r, so it is added in `score.ts` only; the character matcher is unchanged, so existing sound-alike behaviour does not move. `r` folds to `l` (Taiwan speakers say ㄖ as l- or z-like; `l` was chosen as the shared form).

### Tone close vs wrong

`classify.ts` accepts a tone when its template distance is within a strictness margin (relaxed 1.6, normal 1, strict 0.3) of the best tone. `over` is how far beyond that the expected tone fell. `over <= CLOSE_TONE_OVER` (1.0 distance units, tunable in `adapt.ts`) is a *close* miss, anything further is *wrong*. Neutral-tone syllables are never tone-checked.

## 4. Thresholds

| Constant | Value | Meaning |
| --- | --- | --- |
| `WORD_WEIGHT` / `TONE_WEIGHT` | 0.6 / 0.4 | share of the score |
| `PASS_SCORE` | 70 | a pass |
| `PARTIAL_MIN` | 40 | lowest score that earns partial credit |
| `BAND_GREAT` / `BAND_CLOSE` | 90 / 50 | bands: great >= 90, good >= 70, close >= 50, keep-trying below |
| `PARTIAL_WORD_CREDIT`, `CLOSE_TONE_CREDIT` | 0.5, 0.5 | half credit |
| `LOW_CONFIDENCE` | 0.4 | engine confidence under this lowers a match to half |
| `RATING_HARD_FROM` | 50 | Again below, Hard from here |

Boundary behaviour is unit-tested at 39, 40, 49, 50, 69, 70, 89, 90.

## 5. What the score does in the app

### Display
`Score 78 · Pass`, `Score 62 · Almost there`, `Score 35 · Keep practising`, with `Words 85 · Tones 68` under it (only the parts that were checked), then one calm coaching line. The existing per-character marks (check, approx, cross, with text) and the tone chart stay. The visible text uses middle dots and is `aria-hidden`; the live region (`role="status"`) holds a hidden sentence: "Score 78 out of 100. Pass. Words 85. Tones 68." so the score and both parts are announced, and nothing relies on colour. Wording never says wrong, fail or bad (unit-tested for the coaching lines). The retired-words scan (`labels.test.ts`) still passes: no "Quiz/Exercise/Guided" in visible text.

### Guided speak-line step (`SpeakLine.tsx`)
- Pass (>= 70): button **Done**; the step is correct; full XP (`XP_SPEAK` = 15) through the existing repeat-day taper.
- 40-69: a note, "Try again for a full pass, or keep going: this counts as partial credit and costs no heart", **Try again** (the existing record-again button) and **Keep going**.
- Under 40: "No credit for this one yet. Try again, or keep going." **Keep going** is still there: speaking is a coach, not a gate.
- Nothing measured: unchanged self-report ("Got it" / "Not yet"), or Skip.

**Hearts.** `heartCostFor('speak-line')` was already 0 (speaking never costs a heart), so partial credit loses none; this is now tested and stated on the feedback sheet. The step is not requeued (speak steps never are).

**What "Keep going" with partial credit means.** The step's verdict is `correct: false, partial: true`. It is *not* counted correct (so the run is not flawless and accuracy does not include it), it is *not* retried, no heart is lost, and it pays proportional XP: `round(15 x score / 100)` from score 40 (e.g. 60 -> 9 XP, 40 -> 6 XP, 69 -> 10 XP), 0 below 40. The repeat-day taper (`applyRepeatDiscount`) and the daily quiet cap (`creditXp`) apply afterwards as for any XP. The feedback sheet says "Almost there", the score, and "Partial credit, and no heart lost". Resuming a saved run is unaffected (`partial` is an optional field on a step result).

### Speaking card (`Speak.tsx`, Review)
Rating: score < 50 Again, 50-69 Hard, >= 70 Good; never Easy. The existing caps stay: needing the pronunciation shown, or a second recording, lowers Good to Hard. The learner's override ("I said it right" / "I got it wrong") still wins and still gives Good / Again. At 50-69 the next button reads **Keep going**, with **Try again** beside it; the card is scheduled Hard.

**Mastery.** Only a pass is mastery evidence, exactly like today's correct speak. A score under the pass mark that earned partial credit passes `{ partialCredit: true }` to `rate()`, which schedules the card normally but skips `recordEvidence`. Before this change a Hard answer *did* record evidence; for speaking that is now stricter (a Hard from hint or retry capping a pass still counts, because it was a pass). Guided speak-line steps never recorded mastery evidence before and still do not.

**XP in review.** Reviews already pay by rating (`reviewXp`: Good 3/5, Hard 1, Again 0), so partial credit there is the Hard tier. The "proportional from 40, none below" rule is the lesson speak-step rule (`xpForScore`); scores 40-49 rate Again and pay nothing in reviews.

### Sentences in Speaking (`SpeakSentence.tsx`)
Hosts the same `SpeakLine`. A score >= 70 passes (counts for the line history and sentence XP as before); partial says "Almost there. This line will come back another day." and is recorded as not passed. No partial XP outside a guided run.

## 6. Worked examples

Four syllables, words all heard:

| Tones right/close/wrong | tones | score | result |
| --- | --- | --- | --- |
| 4 right | 100 | 100 | great, Pass |
| 3 right, 1 wrong | 75 | 90 | great, Pass |
| 2 right, 2 wrong | 50 | 80 | good, Pass |
| 1 right, 3 wrong | 25 | 70 | good, Pass (boundary) |
| 0 right, 4 wrong | 0 | 60 | close, Almost there: partial credit (rating Hard, 9 XP of 15) |
| 4 close | 50 | 80 | good, Pass |

Words missed, tones perfect: one word of four missed -> 60 x 0.75 + 40 = 85 Pass; two missed -> 70 Pass; all missed -> 40, the lowest partial score (6 XP). Words 76, tones 68 -> 72.8 -> 73 Pass. Words right but tones not checked (neutral tones, or no clear voice): score = words score. Word check off: score = tones score (the `used` field and the "Tones N" line say so). Merger: target 事 `shì` heard as 四 `sì` -> word credit 1.

## 7. How a Whisper-style engine plugs in

Only `heard` and `wordConfidence` come from the engine; the calculator and screens do not change.

1. Replace `syllablesFromChars(targets, words)` in `adapt.ts` (or add a sibling) with a function that converts the engine's output to one pinyin syllable per *target* syllable: transcribe, align the text to the target characters (the existing `alignChars` in `speechMatch.ts` already does the edit-distance alignment), convert each aligned heard character to pinyin with `readingsOf` / `charSounds.json` (or a pinyin library), and return `null` for a target character with no aligned heard character.
2. Fill `wordConfidence` from the engine: per-token probability from Whisper (`exp(logprob)`), or per-word confidence from a hosted API. The calculator treats a match with confidence below `LOW_CONFIDENCE` (0.4) as half credit, because a model that is unsure is not evidence that the learner said it. Leave it `null` if the engine gives none.
3. Optionally set `nearHomophone` when the engine's alternative list contains a different syllable the vocabulary marks as close, to give half credit instead of 0.
4. Per-syllable timing from forced alignment (if used later) can feed the tone checker's segmentation; it does not enter the score.

Caution carried over from `whisper-options.md`: language-model-driven engines repair mispronunciations, so they raise the word part for a learner who said the wrong thing nicely. The 40% tone part (from the pitch analysis, which does not autocorrect) is the counterweight; the weights are the knob if a future engine proves too forgiving.

## 8. Tests

- `score.test.ts`: constants, folding (every owner merger in both directions, and a list of things that must not fold), word credit, all word/tone combinations, renormalisation, `none`, boundaries 39/40/49/50/69/70/89/90 across band, rating, partial, mastery, rounding, weights, XP and the screen words.
- `adapt.test.ts`: tone verdict mapping, character-to-syllable mapping, end-to-end scores from real `speechMatch` results.
- `grade.test.ts`, `xp.test.ts`, `runner.test.ts`, `announce.test.ts`: the scored speak-line verdict, partial XP and taper, no heart lost, not requeued, not flawless, announcements.
- e2e (`lesson`, `sentences`, `mic`): the fake microphone plays a flat tone and the fake recogniser replays a script, so the *words* part is controllable but the *tone* part is not. The assertions therefore check the display format, the live-region sentence, that the band, button label and note agree with whatever score appeared, that committing loses no heart, and no overflow (390 light in `lesson`; 390 and 320 in light and dark in `sentences`). The exact pass/partial split is covered by unit tests, not the browser.

## 9. What is intentionally not measured

- Vowels and consonants beyond the merger folding and the final-only half credit: no phoneme-level scoring, no aspiration (b/p, d/t, g/k), no -n/-ng outside the folded endings, no ü vs u.
- Rhythm, speed, pauses, stress, intonation across a sentence, volume, accent.
- Tone sandhi other than 3-3 (yi/bu are not modelled), and neutral tones are never checked.
- Whether a *homophone* character the recogniser chose was the learner's intent: a heard or sound-alike character both mean "the syllable was said".
- Syllable order beyond what the character alignment gives, and extra words (saying more is free, as before).
- Anything about the learner's voice or identity; audio is not stored.

## 10. Open questions for the owner

1. Is 70 the right pass mark and 60/40 the right split? Both are single constants.
2. Should partial credit also count as the first half of mastery (it currently does not)?
3. `n/l/r` folding is calculator-only; should the character matcher (`looseSound`) get it too so the per-character marks agree?
4. Partial XP outside guided runs (review cards pay by rating; sentences pay only on a pass).
