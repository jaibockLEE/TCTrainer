# Lesson mode: Books 1-3 text extraction (decoder + reviewed per-lesson JSON)

Scope: clean, reviewed source text for all 30 lessons of Books 1, 2 and 3, in the shape `app/scripts/lesson-draft.py` expects (speakers, hanzi, pinyin tokens with word spacing, segs, vocabulary, grammar lines, activities, per-line confidence/flags). Nothing under `app/public`, `app/src`, `lesson-draft.py`, `lesson-audio.py` or `lesson_common.py` was touched (`lesson_common` is imported read-only).

## Verdict

| Book | Verdict | Why |
|---|---|---|
| 1 | **Ready with flagged lines** | 86/86 spoken lines aligned, 85 high + 1 medium (phone number printed with letter O). 1 stage direction (no pinyin in the book). |
| 2 | **Ready with flagged lines** | 117/117 lines aligned (essay lesson 2-8 = 4 paragraphs); 5 lines were corrected from the Read-aloud page to the Text page (2-3 d1-7; 2-4 d1-3, d1-7, d1-10, d1-14, see section 5) and are medium; 12 stage directions with no pinyin. |
| 3 | **Ready** (directions need pinyin) | 156/156 lines aligned, all high. 5 stage directions with no pinyin. |

Totals: 359 spoken lines (353 high, 6 medium) + 18 stage directions (all medium: hanzi only, no pinyin exists in the book). Unaligned lines: 0. Lines needing human review: the 6 medium lines and the 18 directions (list in section 5).

## 1. Root cause of the garbling (this replaces the "learned glyph table" idea)

The old prototype (`.work/lessonmode/decode_pinyin.py`) tried to learn a substitution table from the CSV. That is not needed and loses information. The real mechanism:

* All Latin text in the garbled font subsets (pinyin, some English, running titles) is set in embedded **Type0/Identity-H subsets of Times New Roman v7.0 / Arial v7.0 with no `/ToUnicode` map**, so each 2-byte code is the **glyph id** of the original font. Glyph counts match the system fonts exactly (4685 / 4503), and a scan of all garbled Latin glyphs in the three PDFs (125,408 chars) found 0 glyph ids missing from the system fonts, so `glyph id -> unicode` through `C:\Windows\Fonts\times.ttf` (regular), `timesbd.ttf`, `timesbi.ttf`, `timesi.ttf`, `arial.ttf` decodes **exactly**. PyMuPDF exposes this in `page.get_texttrace()` as chars with unicode `65533` plus the glyph id.
* Word spaces were never lost: the space is glyph 3, a control char that `get_text()` hides. Using glyph ids restores the **book's own word spacing** and exact tone-mark placement (precomposed glyphs).
* Hanzi: dialogue hanzi on the Text pages are set in the `DFPBiaoKaiW5-ZhuIn/PoIn` zhuyin-ruby fonts, vocabulary hanzi in `DFKaiShu`, titles in `SourceHanSerif`: embedded subsets with **no cmap**, undecodable from the font alone. They are not needed: dialogue hanzi come from the clean "Read aloud" activity page (same as Book 4), vocabulary from the CSVs, lesson titles from the clean table of contents (PDF p8-9, hanzi + English for all lessons).
* Independent hanzi check: the Text-page glyph ids of the dialogue are mapped positionally to the Read-aloud characters. 673 glyph ids learned across the three books, **0 conflicts and 0 cross-book disagreements** (323 ids occur in more than one book, so the glyph table is global). 30/30 lessons have identical glyph and character counts. Two glyphs not covered by Read-aloud (both only in stage directions) were set manually from the page image (`gid_manual.json`: 18046 = 凱, 19060 = 敲; my first guess for 18046 was wrong and the page image corrected it).

Layout facts found on the way: speaker names exist only on the Read-aloud page; narrow `PoIn`/`ZhuInN` glyphs are zhuyin tone marks (not hanzi); 13 pt `ARKai` rows are simplified-character hints; glyph 257 is the ideographic-space paragraph indent (essay lesson); stage directions on the Text page are 14 pt.

## 2. What was built

Code (all new, in `app/scripts/decode/`):

* `pdftext.py` decoder: `page_spans`, `page_lines`, `get_text_decoded`, and **`install()`** which monkeypatches `pymupdf.Page.get_text` ('text' and 'blocks') so existing scripts see decoded Books 1-3 text.
* `extract_books123.py` page map (cached), Text-page pinyin lines, Read-aloud items, alignment with `lesson_common.align_line`, Text-page glyph rows.
* `learn_gid.py` glyph-id -> hanzi table + conflict report. `tonecheck.py` pypinyin tone reconciliation. `vocab_pages.py` vocabulary page parse + CSV cross-check.
* `build_books123.py` writes the outputs. `to_draft.py` converts them to the lesson-draft schema. `overrides_books123.json`, `gid_manual.json`, `syllables.json` data.
* Run: `.work/lessonmode/venv/Scripts/python.exe app/scripts/decode/build_books123.py` (about 2 minutes), then `to_draft.py`. The venv needed `pip install fonttools pdfminer.six` (pdfminer only used during investigation).

Outputs in `.work/lessonmode/books123/`: `b<book>-l<NN>.json` (30), `draft/<book>-<lesson>.json` (30, lesson-draft schema 1, text part), `summary.json` (per-lesson flags), `glyph_table.json`, `build.log`.

Per-lesson JSON: `title {zh,en}` (TOC), `objectives`, `pages {p0,text,voc,gram,read,p1}`, `speakers`, `dialogue[]` (`id d1-N`, `kind line|direction`, `speaker A/B/C/D`, `speaker_name`, `hanzi`, `pinyin`, `tokens`, `segs [{h,p,wordId?}]`, `tone_check`, `confidence`, `flags`, `text_page_glyph_match`, `single_source_glyphs`), `vocabulary[]` (CSV row + page pinyin/gloss/POS + flags), `grammar_lines[]`, `activity_lines[]`, `pinyin_section_lines[]` (Book 1), `stats`, `flags`.

## 3. Validation (what each check proves)

1. **Alignment**: every spoken line's pinyin tokens spell the pypinyin readings of its hanzi (`lesson_common.align_line`, sequential through the lesson); all tokens of every lesson are consumed, none left over. 359/359 lines.
2. **Text vs Read-aloud**: they differ in 3 lessons. Fixed to the Text page (the pinyin and audio follow the Text page), each checked on the page image: 2-3 (extra 也 in Read-aloud), 2-4 (冰/熱 swap, extra 您呢？, 麗莎 vs 她, extra 一塊). They are `fix_hanzi` entries in `overrides_books123.json` (same key name lesson-draft's overrides use) and the lines carry `hanzi_corrected_to_text_page` plus the original in `read_aloud_hanzi`.
3. **Tones** (pypinyin incl. `tone_sandhi`, heteronyms, 不/一, neutral tone): 5,694 syllables, 5,536 ok, 96 printed-neutral variants (dìdi, xǐhuan), 62 Taiwan-standard readings pypinyin lacks (期 qí, 和 hàn, 亞 yǎ, 息 xí, 喂 wéi, 質 zhí, 噢 òu, 嗨 hài, 檔 dǎng), **0 unexplained differences**. Remember pinyin is the book's own, so this tests the book, not the decoder.
4. **Vocabulary**: 795 CSV rows vs decoded vocabulary pages: pinyin matches 784/795; 11 differences, all legitimate variants (page shows `yī / yí / yì`, `bú / bù`, `ge` vs CSV `gè`, `hài` vs CSV `hāi`, `òu` vs `ō`, slash variants of 臺灣/他們/姊姊); gloss matches 792/795 (3 differ: 美國, 字 "Chinese character" vs page "traditional character", 頓).
5. **Manual page check** (rendered PNGs viewed and compared line by line): B1 p38, p70, p86 (L3, L5, L6): 20 turns; B2 p49, p66, p67, p94, p154 (L3, L4, L4, L6, L10): 34 turns; B3 p15, p98 (L1, L6): 13 turns. **67/67 complete turns exact** on hanzi, pinyin words, spacing and tone marks (not blind: I printed the decoded lines first and compared them to the page; it is a sample of 10 of about 90 Text pages, 67 of 359 lines, 19 percent). Stage directions seen on those pages: 5, 4 correct, 1 wrong in an earlier build (the manual 凱 guess) and fixed. The remaining 292 lines are verified only by checks 1-4, not by eye. The decode itself is deterministic, which is why I trust it, but a systematic error in the glyph-id mapping would have shown up in the 67.

## 4. Per book / lesson structure

* **Book 1** (10 lessons, 6-12 short turns each, 2 speakers except 1-5 and 1-9 with 3). The PDF has **no separate pinyin-introduction lessons**: each lesson ends with a "語音 Pinyin - Phonetic System" section (initials, the four tones, tone changes for 不/一/third tone, chart pages), exposed here as `pinyin_section_lines` (decoded, not structured). Pinyin-heavy content is therefore in the textbook pages, and the audio `4-Pinyin` track (4:52 for L1, 8:28 for L5) is the matching recording; I did not listen to it, the mapping is from the filename and section heading. Speaker labels are mixed Latin/Chinese: `Gloria`, `王明文`, `明文`, `家文`, `Lisa`.
* **Book 2**: 2-8 "A Typical Day for Gloria" is an **essay** (no speakers, 4 paragraphs, the longest paragraph has 63 pinyin tokens), like Book 4 L6/L10: needs the draft script's essay path (`regroup`). 2-3, 2-5, 2-7, 2-9 have 3-4 speakers. Most lessons open with a scene-setting direction.
* **Book 3**: longest dialogues (13-18 turns, 170-262 tokens/lesson), 3-1 and 3-10 have 4 speakers. Directions carry English in 3-1 ("(Someone knocks on the door.)", in `english`).
* Speaker count: 9 lessons have more than 2 speakers (1-5 and 1-9: 3; 2-3 and 2-7: 4; 2-4, 2-5, 2-9: 3; 3-1 and 3-10: 4). lesson-draft supports A/B only ("only A/B supported" warning); my JSON uses keys A..D.
* Culture-note units sit between lessons (3 per book) and are excluded; activity pages are cut at the first culture page.

## 5. Flagged lines needing human review

Medium confidence spoken lines (6):

* 1-7 d1-8 `我的手機號碼是（五一七）三六O四二五九。`: the book prints a letter O for zero; pinyin says líng. Decide: keep O, or change to 零/〇 (pinyin uses líng).
* 2-3 d1-7, 2-4 d1-3, d1-7, d1-10, d1-14: hanzi taken from the Text page, not Read-aloud (verified on image p49, p66, p67); original in `read_aloud_hanzi`. Low risk.

Stage directions (18: B1 1, B2 12, B3 5; all medium, hanzi only): 1-10 d1-3; 2-1, 2-2, 2-3, 2-4, 2-6, 2-7, 2-10 d1-1 (7 exist only on the Text page and were decoded through the glyph table); 2-5 d1-1, d1-11; 2-9 d1-1, d1-8, d1-10; 3-1 d1-1, d1-8; 3-5 d1-1, d1-5; 3-9 d1-5. The book gives no pinyin for them (lesson-draft generates with pypinyin and flags). Read-aloud directions sometimes carry stray pinyin or a digit (`（休息室xiūxíshì）`, `（…百貨公司）2`), stripped and flagged `stray_latin_removed_from_direction`.

Weaker hanzi cross-check: 98 of 359 lines contain at least one glyph id seen only once in all three books, so the Text-page glyph check cannot confirm those characters independently (alignment and tones still apply). `single_source_glyphs` in each line JSON.

Mixed apostrophes are as printed (`Jiā'ān` straight in some lines, `nǚ’ér` curly in others): normalise at integration.

## 6. Integration notes (field mapping to lesson-draft.py)

* Easiest path: consume `draft/<book>-<lesson>.json` (schema 1 text part) or the richer `b*-l*.json`; do not re-parse the PDF. Mapping: `dialogue[].id -> lines[].id (d1-N)`, `speaker A/B/..`, `hanzi`, `pinyin` (tokens joined, punctuation attached), `segs` (same shape and same `lesson_common.build_segs`/`VocabIndex` used, wordId against `words.json`), `practice:false` for directions, `english` empty for translation to author, `_confidence`/`_flags` are extras to drop. `title.zh` is from the TOC; `title.pinyin` is empty (generate as the draft does).
* Running lesson-draft.py unchanged on Books 1-3 does not work even with the decoder: tested `pdftext.install()` + `lesson-draft.py` on 3-1, 3-5, 3-6 (`.work/lessonmode/books123/try_draft.py`). Decoded tokens are right (170 for 3-1, 253 for 3-5, 184 for 3-6, equal to mine) but (a) lesson start marker is "By the end of this lesson", Books 1 and 2 say "At the end of this lesson" (the page map in my JSON uses "Learning Objectives"), (b) `read_aloud_lines` loses turns (3-6 yields 5 items instead of 15) because Book 3 names contain ideographic spaces (`麗　莎`) and latin names, (c) `is_pinyin_line` (>=40 percent toned) drops lines like `lǚxíng de ma?` (misaligns following lines), (d) `parse_grammar` runs with the shim but only partly (3-1: 3 of 5 notes; 3-6: 5 of 6, titles/explanations not found for some). Hence the separate extractor.
* Grammar: `grammar_lines[]` is clean decoded text with page/x/y/kind (hanzi, pinyin, english, garbled_hanzi); structuring into patterns is still open. Example sentences, titles and explanations are real characters, so the draft's `parse_grammar` with `pdftext.install()` is the route; expect the same ~1 hour per book of review noted for Book 4.
* `pinyin_section_lines` (Book 1 only) is extra content not in lesson-draft: decide whether lesson mode uses it (tone/pinyin drills would map to the `4-Pinyin` and `5-Tone Differentiation` audio).
* Dialogue English translations do not exist in the books (same as Book 4).
* Environment dependency: the decoder reads `C:\Windows\Fonts\times*.ttf`/`arial.ttf` (Windows only). Copy them next to the scripts or pre-generate `glyph_table.json`/the output JSON if a CI without Windows fonts is ever needed. The produced JSON does not need them.
* Licensing of the textbook text should be confirmed before shipping, as noted in the first recon.

## 7. Audio structure (sources/audio, not processed here)

* **Book 1**: `第NN課/課本` = 4 tracks (`B1-LNN-1-Text`, `2-Vocabulary`, `3-Grammar`, `4-Pinyin`), `作業本` = 2 (`5-Tone Differentiation`, `6-Recognizing the character`). Text tracks are short (L1: 1:53) so line gaps are short, as in the first recon.
* **Book 2**: `課本` = 3 tracks (Text, Vocabulary, Grammar), `作業本` = 3 (`4-Tone Differentiation`, `5-Recognizing…`, `6-Listen to the dialogue and select the correct answer`). **`第02課/課本` holds 31 files: `B2-L00` plus the textbook tracks of all 10 lessons** (duplicates of the other lessons' own folders; each lesson folder 第01..10課 has its own 3 tracks, counts verified). `lesson_common.audio_dir(book, lesson)` already points at `第{lesson}課/課本`, so use the lesson's own folder and select by filename prefix `B2-LNN-`; never glob the whole 第02課 folder. Differing duplicates noted in the first recon (L04 Text, L08 Text, L09 Text, L05/L07/L08 Grammar) mean the 第02課 copies may be other encodes: ignore them. Text durations: L1 3:56, L8 (essay) 6:24.
* **Book 3**: `課本` = 3 tracks, plus `B3-L00` (intro) in 第01課/課本 only; `作業本` = 4 (`workbook Part II..V`). L1 Text 6:57.
* Titles: tracks start with the title announcements (trim as for Book 4).

## 8. Open items

* The decoder verifies pinyin and dialogue hanzi; lesson titles come from the TOC (clean). Stage-direction pinyin and English translations remain to be authored.
* Optional second human pass on the 6 medium lines and a spot check of the 98 weaker-hanzi lines.
* Not done: audio segmentation (out of scope), grammar structuring, structured Book 1 pinyin section.

## 9. Pipeline status after the Book 3 pilot, and what Books 1 and 2 still need

Scripts (changed by the Book 3 pilot, `app/scripts/`): `lesson-draft.py --source decoded --book N --all` builds the text part from `.work/lessonmode/books123/draft/*.json` + `b*-l*.json` (speakers A-D plus narrator N, ideographic-space names, stage directions with practice=false and pypinyin pinyin that an override can replace, apostrophes normalised to ’, grammar structured by `parse_grammar_decoded`, comprehension from the override). `lesson-audio.py` is unchanged for Books 4-5 and gained Book 1-3 gates (see its docstring): end-tag regex tolerant of "现在是你的 turn。", English narration ignored by the round-trip similarity, `audio.no_clip`. `lesson_common.char_candidates` accepts 姊 jie. Override keys added for decoded books: `english` by line id (original decoder ids), `lines {id: {pinyin}}` for stage directions, `split {lineId: [en1, en2]}` (splits an over-long monologue turn at a sentence end; later ids shift by one, so audio overrides use the new ids), `grammar {title, pattern, explanation, examples_en, fix_pinyin, drop_examples, add_examples, omit, watch_out}`. Reference implementation of the override content: `app/scripts/lesson-overrides/3-*.json` (generated from `.work/lessonmode/ov3_*.py` + `mk_ov3.py`; the JSON is the source of truth).

Both agents: stage outputs with `--out-dir .work/lessonmode/staging/book<N>/lessons` for both scripts, validate with a copy of `.work/lessonmode/validate-staging3.mjs` (change the `staging/book3` path), run `lesson-audio.py --book N --all --transcribe-only` first (slow, cached per `b<book>l<NN>`), then `--refine`. Select tracks only by the lesson's own `B<book>-L<NN>-1*` prefix (already what `find_text_track` does inside `audio_dir`).

### Book 1 (pinyin-section lessons, short gaps)

* **Grammar parser does not find the notes** (0 of ~30): Book 1 prints the pattern number glued to the pinyin line (`1 bú / bù`, x=86, kind pinyin) and Book 2 as `oth 1` at x=166 (Book 3: x=62). The "Exercise" heading is `Exercise` (B1) / `Exercise 1`, `Exercise 2` (B2) so the exact-match cut in `parse_grammar_decoded` needs `^Exercise( \d+)?$`. Patterns are also printed as formula lines (`S + 不 (Negative Adverb) + V`) and "Examples:" sentences without pinyin, then the worked (1)-(4) examples. Make `parse_grammar_decoded` take a per-book tag matcher, dump with `.work/lessonmode/gdump.py` (adapt `3` to the book) and author the `grammar` override as for Book 3. Book 1 notes are very simple (不, 嗎, 的...): keep the English short.
* **Speakers**: names are mixed Latin/hanzi (`Gloria`, `Lisa`, `王明文`, `明文`, `王家文`); 1-7 has `李小姐` with no pinyin/english (`_needs_review`): add `speakers {"李小姐": {pinyin: "Lǐ xiǎojiě", en: "Ms. Li"}}`. Gloria/Lisa speaker pinyin equals the name (fine). 1-5 and 1-9 have 3 speakers.
* **Text issue to decide**: 1-7 d1-8 phone number printed with a letter O (`三六O四二五九`, pinyin says líng): decide O vs 〇 with a `lines` override (hanzi) before audio. Only one stage direction (1-10 d1-3); give its pinyin in `lines`.
* **Pinyin-section content** (`pinyin_section_lines`, 20-58 rows per lesson, initials/finals/tones/tone changes/charts, plus the `4-Pinyin` and `5-Tone Differentiation` tracks) is not in the lesson schema. Recommended: skip it for the pilot and list it as not shipped; if wanted, it needs a new step type and its own design pass, not this pipeline.
* **Audio**: Text tracks are short (L1 1:53, 6-12 turns of 2-10 hanzi) and the gaps between lines are 0.7-1.2 s (Book 3: median 1.5 s, range 0.8-2.4 s between consecutive clips), so (a) `--refine` is required (the proportional DP picks bad gaps for 3-hanzi lines), (b) the 1.2-7.5 chars/s rate check and the 0.45 per-line floor may trip on 2-4 hanzi lines such as 你好 (whisper returns a different greeting): check each flagged line by listening to the clip boundaries in the transcript cache before relaxing anything, and (c) `detect_window` needs the "Now it's your turn" tag after the first pass: look at the `.asr.json` of 1-1 first. The `B1-L00` intro may not exist; select `B1-L01-1*` only. If the tag is missing or transcribed oddly, give `audio.window` in the override.
* Vocabulary ids: Book 1 lines mostly resolve to `b1-*` word ids from `VocabIndex`; unresolved words simply have no wordId (the validator only rejects wrong ids).

### Book 2 (essay lesson 2-8, 3-4 speakers, duplicate audio folders)

* **2-8 "A Typical Day for Gloria" is an essay**: 4 paragraph lines of 92/77/42/38 hanzi from the decoder, one speaker (narrator `A`). A clip must be <= 20 s (about 34 hanzi), so the paragraphs have to be regrouped into 18-34 hanzi lines like 4-6 / 4-10 / Book 5. `regroup()` in `lesson-draft.py` works on text items, not on decoded segs: add a decoded-segs splitter (split at sentence-end seg, then at commas; pinyin from the printed tokens as `_split_decoded_line` does; the `split` override only splits in two, so generalise it to n-way or call `regroup` logic) and use `--refine` for audio (pauses do not follow the text breaks). Expect to hand-tune `audio.window`/`manual` breaks like Book 5.
* **Speakers**: 2-3 and 2-7 have 4 speakers (A-D) + narrator N: supported. Check `side` alternation in the staged JSON. 12 stage directions (2-1..2-4, 2-5 x2, 2-6, 2-7, 2-9 x3, 2-10): give each `lines {id: {pinyin}}` by hand; the decoded draft has `（休息室xiūxíshì）` style stray latin already stripped. 2-8 has no narrator-direction.
* **Medium lines**: 2-3 d1-7 and 2-4 d1-3, d1-7, d1-10, d1-14 take hanzi from the Text page (not Read-aloud); the original is in `read_aloud_hanzi` of `b2-l0N.json`. The recordings follow the Text page: verify with the whisper round trip.
* **Grammar**: same parser gap as Book 1, plus `Exercise 1/2` headings and `※Note:` lines inside the worked-example block; a pattern may print its formula lines (`S + QPr + (N) + 都 + V`) with their own example sentences, so the note `pattern` is often available verbatim.
* **Audio folder duplicates**: `Book2/第02課/課本` holds 31 files (`B2-L00` + all ten lessons' tracks). `find_text_track(book, lesson)` globs `B2-L02-1*` inside the lesson's own folder, so it returns the right track; never glob the whole folder. The differing duplicates (L04/L08/L09 Text) are other encodes and are ignored. Text durations: L1 3:56, L8 6:24.
* Titles: tracks start with the title announcement (trim as for Book 3, done by `detect_window`).
