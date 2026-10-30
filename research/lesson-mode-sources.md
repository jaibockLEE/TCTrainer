# Lesson mode: source recon (PDFs + audio)

Scope: feasibility of building Duolingo-style guided lessons from Let's Learn Mandarin books 1-5. Prototype: Book 4 Lesson 5 (`.work/lessonmode/b4l5/raw.json`, clips in `.work/lessonmode/b4l5/clips/`). Nothing under `app/` or `worker/` was touched.

Verdict: **GO WITH CAVEATS.** Books 4-5 extract almost cleanly from the PDF text layer. Books 1-3 have a font-encoding problem (garbled pinyin, garbled vocab hanzi) that is fixable but needs a decoder plus review. Audio segmentation is accurate for dialogue-format lessons (18/18 lines aligned on the prototype), but needs per-format handling for Book 5 (essay) and Book 1 (short lines).

## 1. PDFs

- All five PDFs have a **text layer** (not scans). Pages: B1 196, B2 204, B3 224, B4 240, B5 208. Fonts are embedded Identity-H CID fonts.
- Page numbers below are 1-based PDF pages (printed page = PDF page - 12 in B4 L5, e.g. PDF 86 = printed 074).
- Book 4: lessons start at PDF 13, 27, 45, 67, 85, 105, 127, 145, 163, 179 (objectives page "By the end of this lesson"). Culture-note units sit between lessons 3/4... and 6/7 (e.g. 64-66, 124-126).
- **Book 4 Lesson 5 = PDF 85-104**: 85 objectives; 86-88 text (dialogue, with pinyin lines); 89-90 vocabulary (25 words) and "phrases"; 90-98 grammar (5 patterns, each = explanation + examples, a practice-sentence page, a fill-in "Exercise"); 99-104 "Classroom Activities" (1 read-aloud dialogue with speaker labels, 2 fill-in-the-blanks, 3 reading comprehension, 4 pair interview table, 5 diagram + questions).
- Layout (rendered and viewed p86, p91, p99): dialogue pages = illustration, avatar icon per speaker (the speaker is only identifiable by the avatar image; the text layer has no speaker label), hanzi with zhuyin ruby, pinyin line below each. Grammar pages = numbered pattern, English explanation, example sentences with pinyin + English; exercises = "answer using pattern X" with `A：... B：______。`, "complete the sentence" with a word hint in parentheses, "describe the picture". The speaker-labelled dialogue is on the "Read aloud" page (PDF 99-100), which is the clean source for speaker + hanzi.
- Exercise types in the book: open sentence-completion with a hint pattern (most common), fill-in-the-blank on the dialogue (hanzi or pinyin), reorder words (`①我 ②學生 ③不是`, Book 1-2), read-aloud, reading comprehension questions, pair interview, picture description. No matching exercises seen in B4 L5; reorder is Book 1-2.
- **Workbook text is not in any of the PDFs** (only the audio exists): there is no workbook source text/answers to extract.

### Text-layer health per book (important)

| Book | Hanzi | Pinyin | Notes |
|---|---|---|---|
| 4, 5 | clean | clean (real Unicode with tone marks) | B4/B5 have 0 pages with garbled hanzi. Some pages carry tiny noise lines (zhuyin-ruby residue, single chars) and some culture-note English is garbled in B3 (see below). |
| 1, 2, 3 | body text clean; **vocabulary hanzi garbled** (private/ExtA codepoints, 62/89/71 pages) and running titles garbled | **garbled**, e.g. `:ԁMLČMLHJǀQJ]Xz` for `Wǒ jiějie gōngzuò`; some English captions garbled too (`3OHDVHSXWWKH...` = "Please put the..." ) | Garbling is a deterministic substitution: unaccented letters are ASCII+29; accented vowels map to a small glyph table. Word spaces are lost. |

Prototype fix for B1 (`decode_pinyin.py`): learn the glyph table by aligning garbled strings against the known vocab pinyin in `Book1_corrected.csv`. Result: 277 lines uniquely matched, 23 accented glyphs learned, and page 41 decoded to `WǒjiějiegōngzuòWǒgēgebùgōngzuò`. Remaining defects: a few low-vote glyphs are wrong (e.g. `0`->`ǚ` should be ASCII `M`; fix by requiring >=3 votes and excluding the ASCII-letter block), digits/punctuation, and word boundaries need re-spacing (syllable DP, or align to hanzi). Expect ~95% correct after that, the rest needs review. Vocabulary for B1-B4 already exists in the CSV, so garbled vocab pages do not need decoding.

## 2. Tool chain and accuracy

Installed (all in `.work/lessonmode/venv`, Python 3.14):

```
python -m venv .work\lessonmode\venv
.work\lessonmode\venv\Scripts\pip install pymupdf rapidocr-onnxruntime imageio-ffmpeg numpy faster-whisper pypinyin
copy ...\venv\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe .work\lessonmode\ffmpeg.exe
```

Extraction for B4 (`extract_b4l5.py`, `import pymupdf; page.get_text()`): no OCR needed.

Accuracy on B4 L5 (checked against rendered pages and the CSV):
- Dialogue: 18 items (17 spoken lines + 1 stage direction). Hanzi + speaker from the "Read aloud" page: 18/18 correct. Pinyin from the text pages: 17/17 correct after sentence-count re-merging (the first naive version split one speaker line in two because pinyin wraps on physical lines).
- Vocabulary: 25/25 match `Book4_corrected.csv` on hanzi, pinyin and English. The only diff is straight vs curly quotes in item 16. Item 24/25 (`各式各樣`, `中山站`) have no POS in the book (CSV calls them "phrase").
- Grammar: **raw only.** The book interleaves explanation, examples, a title tag printed after the explanation (e.g. `早就……了zǎo jiù... le / long since`), the practice-sentence page and the exercise, and the exercise for pattern 1 continues on the page where pattern 2 starts. `raw.json` has `grammar_lines[]` (page, text, heuristic kind: hanzi_sentence / pinyin / marker / other). Structuring into 5 patterns is a deterministic follow-up but needs a review pass; ~1 hour of scripted work per book layout.
- Activities: fill-in-the-blank text, reading passage, comprehension questions, interview prompts, ranking diagram text all come out. Blanks appear as `　　　` runs; the blank answer words are not given, so answer keys must be derived from the dialogue by diffing (easy for the dialogue fill-in).
- Exercises have no answer key anywhere (open-ended). Anything auto-graded must be authored or LLM-generated.

OCR check (RapidOCR on rendered Book 1 p39-40): **not good enough for Traditional Chinese** with this model set (outputs simplified `结婚`/`法国`, drops characters, no tone marks, zhuyin ruby interferes). Treat OCR as a fallback for review only; the text layer + decoder is better.

Effort for the other books (my estimate, not tested end to end):
- B5: like B4 (clean text layer). Lessons are essays, not dialogues, plus a separate "Text in Pinyin" page. Prototype per-lesson parser ~half a day; 10 lessons mostly automatic.
- B3: body text clean; need the pinyin decoder for pinyin lines and the culture notes; vocab from CSV. ~1 day + review.
- B1/B2: same decoder; more exercise types (reorder, tone differentiation). ~1 day each + review.
- LLM-assisted review recommended for: pinyin in B1-3 (decode + hanzi cross-check), grammar structuring, and English glosses. For lesson generation itself the CSV vocab can be the ground truth; do not generate pinyin from hanzi with pypinyin alone (3/17 lines matched exactly on B4 L5 because the book uses sandhi forms such as `yí ge`, `bú`, neutral-tone `de`; use it only as a cross-check).

## 3. Audio

### 3a. Inventory (321 mp3 files, 2.1 GB, 1183 min; all 44.1 kHz stereo 256 kbps except one 16 kHz mono 16 kbps)

- **The five zips are byte-identical duplicates** of the extracted folders: for every file, name + size + CRC32 match (60, 88, 71, 71, 31 entries; zero extras either side). Safe to ignore/delete `Book*.zip`.
- Book 1: 6 tracks per lesson: 1 Text, 2 Vocabulary, 3 Grammar, 4 Pinyin, 5 Tone Differentiation, 6 Recognizing the character. 10 lessons, complete.
- Book 2: 1 Text, 2 Vocabulary, 3 Grammar, 4 Tone Differentiation, 5 Recognizing the character, 6 Listen to the dialogue and select the correct answer. 10 lessons.
- Books 3, 4: 1 Text, 2 Vocabulary, 3 Grammar, 4-7 workbook Parts II-V. 10 lessons each, complete.
- **Book 5: only 1-3 per lesson, no workbook audio** (31 files = 30 + `B5-L00`).
- Irregularities:
  - `B2/第02課/課本/` also contains the textbook tracks of lessons 1 and 3-10 (27 files + `B2-L00.mp3`). They duplicate the ones in the correct lesson folders (21 of 27 byte-identical; **6 differ**: L04-Text, L05-Grammar, L07-Grammar, L08-Text, L08-Grammar, L09-Text, i.e. different encodes or versions; durations not reconciled). Use the file in the folder matching the lesson number; reconcile the differing ones by listening if it matters.
  - `B2-L00.mp3`, `B3-L00.mp3`, `B4-L00.mp3`, `B5-L00.mp3`: ~30 s intro tracks sitting in `第01課/課本` (B2: in 第02課). B1 has none. Ignore.
  - `B4-L04-2-2Vocabulary.mp3`: typo (`2-2Vocabulary`). Parse tracks by leading `-N-` and fuzzy name.
  - Book 1 also has Pinyin (68 min total) and Tone tracks that are pronunciation drills, not lesson content.
- Duration by type (unique files, minutes): Text B1 31 / B2 54 / B3 80 / B4 98 / B5 131; Vocabulary 39 / 41 / 58 / 64 / 90; Grammar 30 / 32 / 33 / 35 / 22; workbook 34 / 36 / 48 / 44 / none; Pinyin (B1) 68.

### 3b. B4 L5 Text track (`B4-L05-1-Text.mp3`, 10:21)

- Structure (from silence analysis + a faster-whisper "small" transcript used only to check): 0-23 s title announcements ("課文", "Text"); 24-225 s the **full dialogue read line by line** (the clip source); ~227 s "Now it's your turn!"; ~229-607 s role-play replay with ~10 s learner pauses (about 38 long gaps). The role-play half is a reusable shadowing track but is not segmented.
- Silence detection: ffmpeg-free numpy RMS at 10 ms, threshold -40 dB. Gap >=1.3 s separates lines; shorter pauses (0.3-1.2 s) occur inside lines. Raw gap threshold alone gives 20 segments for 18 items (two lines split at a sentence pause).
- Method that works (count + order, no forced alignment): candidate gaps >=0.9 s inside the first-pass window, then a DP that picks N-1 boundaries so the cumulative duration fraction follows the cumulative hanzi-count fraction, with a bonus for longer gaps (`choose_boundaries` in `extract_b4l5.py`). The window (22.0-227.5 s) is the only manual input.
- Result: **18 segments = 18 items (17 lines + 1 stage direction read aloud), speakers alternate Fangyi/Liya strictly**, boundaries identical to my hand-checked ground truth. A second check transcribed every clip back with Whisper: **18/18 clips contain the expected line** (differences only simplified/traditional and homophone noise; e.g. clip 1 correctly = "莉亞，我是芳宜。明文請我帶你去逛夜市。你後天有空嗎?").
- Caveat found and fixed during the work: the first run included the "Text" announcement in clip 1 and the "Now it's your turn" tag in clip 18 because the window edges were wrong. So every lesson needs a window check (cheap: first gap >=1.3 s after the title block; last gap before the "your turn" tag).
- Clips: 18 mono 22.05 kHz mp3 at 24 kbps via ffmpeg = **534 KB total** for the dialogue (opus 16 kbps voip is ~35% smaller: e.g. clip 1 18.9 KB vs 28 KB). Quality is fine for speech. The stage-direction line is read by the narrator; keep it out of line-by-line practice.
- Manual-correction approach: store `{lessonId, window:[t0,t1], boundaries:[...]}` in a JSON override file, default to the DP result, and only open the file for lessons where (segments != items) or an automated check (see risks) fails.

### 3c. Does it generalize? (one lesson from Book 1 and one from Book 5)

- **Book 1 L3 Text (2:22):** same skeleton: unit title, "課文 Text", dialogue pass at 21-59 s, "Now it's your turn!" at 61 s, then practice replay. ASR found 11 dialogue lines. But lines are short and the pauses between lines are shorter: gaps in the first pass are 0.7-1.2 s (not >=1.3 s), with 0.7-0.8 s pauses inside lines too. The simple threshold is not sufficient; the DP still applies but with a lower min gap (~0.6 s) and more risk of mis-splits. Book 1 dialogues are also short enough that line-level audio is mostly unambiguous. Expect to need manual boundary files for a fraction of B1 lessons.
- **Book 5 L5 Text (13:11):** different: the Text is an **essay** read paragraph by paragraph (no speakers), with a longer intro (unit + lesson titles, 28 s), first pass 29-265 s, "Now it's your turn!" at 266 s, then ~9 s pauses for shadowing. Silence structure: 37 gaps >=0.5 s in the first pass, paragraph breaks at ~1.3-2.0 s (69.6, 120.5, 161.3, 198.2, 243.6, 265.6); sentence/clause pauses 0.5-1.0 s overlap with commas. Result: paragraph level is easy; sentence-level segmentation would require clause-length DP (split text at punctuation) or ASR timestamps. Whisper small gives usable timestamps (segments ~3-10 s) but outputs a mix of simplified and traditional and needs a text-matching step. Treat B5 audio as paragraph/sentence-chunk practice, not per-line.
- Conclusion: the dialogue approach (B4 and likely B2-B3: dialogue format with 1.5-2.5 s inter-line gaps) holds. B1 needs tuned thresholds; B5 needs a different unit (paragraph/sentence) and ASR or clause DP. All tracks start with title announcements that must be trimmed.

### 3d. Size and runtime

- All unique audio (294 files, 1071 min after removing the duplicated B2 copies and L00s counted separately) transcoded whole to 32 kbps mono: **~257 MB** (24 kbps ~193 MB). Measured on B4 L5 Text (621 s): mp3 32 kbps/22 kHz mono = 2.49 MB; opus 24 kbps voip = 1.66 MB.
- Shipped content realistically needed per lesson is much smaller: dialogue first-pass clips only. Text tracks total 394 min; first pass is ~1/3 of the track and speech-only ~85% of that, so ~110-130 min -> **~25-32 MB at 32 kbps** for all 50 lessons (B4 L5 measured 534 KB at 24 kbps, ~0.7 MB at 32 kbps). Add vocabulary clips (word audio) and the grammar example sentences only if wanted: vocab tracks are 292 min whole (~70 MB at 32 kbps) but contain a lot of silence/repetition; trimming would roughly halve it.
- "Few hundred KB per lesson" is realistic for dialogue clips at 16-24 kbps (B4 L5: 534 KB at 24 kbps mp3; ~350 KB opus 16 kbps). Book 5 lessons are 2-3x longer (13 min tracks), so ~1 MB per lesson at 24 kbps.
- Batch runtime on this CPU: ffmpeg mp3 32k transcode of a 621 s track took 2.3 s (~270x real time), opus 7.8 s (~80x). Whole library: mp3 ~5 min, opus ~15 min. Silence gap analysis is seconds per track. Whisper small (int8, CPU) runs ~8x real time: ~100 s for a 13 min track; all Text tracks (394 min) would take ~50 min. ASR is only needed for QA or Book 5.

## 4. Prototype output

`.work/lessonmode/b4l5/raw.json` contains: `dialogue[]` (type line/direction, speaker, hanzi, pinyin, audio {start,end,file}), `dialogue_audio` (window, practice region), `vocabulary[]` (25, order/hanzi/pinyin/pos/english), `grammar_lines[]` (page-ordered classified lines of p90-98), `activities` (fill-in text, reading passage, questions, pair-interview prompts, diagram ranking and questions), and a `workbook` stub saying there is no text source. Clips: `.work/lessonmode/b4l5/clips/b4l5_lineNN.mp3` (18 files, 534 KB). Scripts: `.work/lessonmode/{extract_b4l5.py, decode_pinyin.py, seg_probe.py, probe_all.py, inventory.py, ocr_test.py}`.

Keying: words.json ids are `b4-5-1`; CSV `Lesson Number` is `5_1`, `Lesson` 5, `Order` 1. Dialogue lines can use `b4-5-L01..L18` (items within lesson); vocab links by existing word id (lesson 5 -> words `b4-5-1..25`). Book 4 CSV has 10 lessons (Lesson col 1-10) consistent with the PDF.

## 5. Risks

1. **Books 1-3 pinyin/vocab-hanzi garbling** in the PDF text layer (a font encoding issue). Fixable with the learned glyph table plus re-spacing, but needs review and a per-book table; OCR is no substitute (poor Traditional Chinese and no tone marks).
2. **Audio segmentation is format-dependent.** Dialogue tracks (B4, likely B2/B3) work with gap + count + order; B1 (short lines, ~0.7-1.2 s gaps) needs tuning; B5 (essay) needs paragraph/sentence units and ASR or clause DP. Each lesson needs window trimming (intro announcements, "Now it's your turn!" tag) and an automated sanity check (segment count == line count; ASR round trip) with a manual override file.
3. **No source for workbook content or answer keys.** The PDFs are textbooks only; workbook audio (B1-4) has no text, B5 has no workbook audio. Textbook exercises are open-ended (no keys), so auto-graded exercise types (fill-in blanks from the dialogue, reorder, listen-and-choose) must be generated from the dialogue/vocab/CSV, not copied from the books; grammar sections need a structuring/review pass.

Other notes: Book 2 folder misfiling and 6 non-identical duplicate tracks; filename typos; copyright/licensing of the textbook audio and text should be confirmed before shipping any extracted content in the app.
