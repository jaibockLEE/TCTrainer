# Learning Features: Implementation Research (TCTrainer)

*Researched October 2026. Target: free/low-cost PWA for Taiwanese Mandarin (Traditional characters), one class/school, ≤100 concurrent users, ~$0/month.*

## TL;DR decisions

| Area | Recommendation | License | Cost |
|---|---|---|---|
| SRS | **ts-fsrs** (FSRS v6) | MIT | $0, client-side |
| Word audio | **Pre-generated MP3s** (Azure zh-TW neural voices, F0 tier), served as static files; `speechSynthesis` only as fallback | n/a (you own the output) | $0 (one-time generation) |
| Speaking feedback | Tier 1: record and compare by ear. Tier 2: **pitchy** pitch contour vs. tone template. Tier 3 (opt-in): **Azure Pronunciation Assessment zh-TW** | 0BSD / paid API | $0 → ~$1/audio-hour |
| Writing | **Hanzi Writer** + hanzi-writer-data, with a Taiwan-MOE override list for characters whose stroke order differs | MIT + Arphic PL | $0 |
| Zhuyin | Per-word zhuyin/pinyin taken from MOE data, plus a small converter table and **Bpmf** IVS fonts | CC0/OFL | $0 |
| Dictionary | **moedict-data** (MOE, Taiwan readings) as the main source; **CC-CEDICT** for English glosses | MOE CC BY-ND 3.0 TW / CC BY-SA 4.0 | $0 |

---

## 1. Spaced repetition: use FSRS (ts-fsrs), not SM-2

**Why FSRS:** It models stability, difficulty and retrievability for each card, so it needs fewer reviews than SM-2 for the same retention. Anki now uses it by default. You can also set `request_retention` (e.g. 0.9) per class. **ts-fsrs** ([repo](https://github.com/open-spaced-repetition/ts-fsrs)) is MIT-licensed and actively maintained (v5.4.2 released Sept 2026; implements FSRS v6), and it works in the browser. Its API is `createEmptyCard()`, `fsrs(params)`, `repeat()` / `next(card, now, Rating)`, `get_retrievability()`, `forget()`, `reschedule()` and `rollback()`. The optimizer (`@open-spaced-repetition/binding`) can fit per-user parameters once a user has a few hundred reviews. Keep SM-2 only as a mental model; it has no advantage here.

**Data model (one card per user × word × skill):**

```
Word(id, trad, zhuyin, pinyin_num, gloss_en, audio_url, tocfl_level, lesson_id)
Skill = RECOGNITION (字→meaning) | RECALL (meaning→字/pinyin) | TONE (字→tone/zhuyin)
      | LISTENING (audio→字/meaning) | WRITING (meaning+audio→handwrite) | SPEAKING (optional)
Card(user_id, word_id, skill, due, stability, difficulty, elapsed_days, scheduled_days,
     learning_steps, reps, lapses, state, last_review, suspended, leech, updated_at)
ReviewLog(id UUID, user_id, word_id, skill, rating, review_ts, duration_ms, card_snapshot, device_id)
```

- Add skill cards **gradually**: create RECOGNITION first, then add RECALL/TONE once RECOGNITION stability is above about 3 days, and WRITING only for characters the teacher selects. Otherwise the daily review count multiplies.
- **Grading from automated answers:** wrong = Again; right but slow or with a hint = Hard; right = Good; right and fast = Easy. Use `duration_ms` thresholds to tell these apart.
- **Weak-word tailoring:** mark a card as a **leech** when `lapses ≥ 6` (Anki's default is 8; use a lower number for learners). When that happens, suspend it and show a remediation card (mnemonic, component breakdown, minimal pairs). Build a "weak words" drill sorted by lowest `get_retrievability()` and highest `difficulty`. Show lapses per word on the teacher dashboard so class-wide trouble words stand out. Avoid sibling interference by not showing two skills of the same word on the same day.
- **Offline-first sync:** store cards and logs in IndexedDB (via Dexie, Apache-2.0). Treat the **ReviewLog as the source of truth**: it is append-only, uses UUIDs, and syncs as a simple union. On conflict, rebuild card state by replaying logs in timestamp order (ts-fsrs has history/reschedule helpers for this) instead of using last-write-wins on the card row. A free tier of Supabase, PocketBase (self-hosted) or Firebase is enough for 100 users.

## 2. Pronunciation

**Audio playback: pre-generate, don't rely on `speechSynthesis`.**
- `speechSynthesis` with zh-TW voices depends on the device. iOS has "Meijia" (zh-TW). Android depends on whether the Google TTS "Chinese (Taiwan)" voice pack is installed. Windows has Hanhan/Yating/Zhiwei if the zh-TW language pack is present, and Edge exposes Azure "Online (Natural)" voices. Results vary, some devices fall back to a zh-CN voice (mainland accent), and polyphones are often read wrong (e.g. 和 hàn, 垃圾 lèsè in Taiwan).
- **Better:** generate MP3/Opus files once and serve them as static PWA assets, which also lets them be cached for offline use. Azure F0 includes 0.5M neural TTS characters/month free ([pricing](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/)). That covers roughly 5k words plus 5k example sentences in a single month. The Taiwan voices are `zh-TW-HsiaoChenNeural`, `zh-TW-HsiaoYuNeural` and `zh-TW-YunJheNeural`. Use SSML `<phoneme>` to fix polyphones. Google Cloud TTS (cmn-TW voices) also has a free tier.
- [edge-tts](https://github.com/rany2/edge-tts) (GPL-3.0, Python) produces the same voices with no key. However, it uses Edge's undocumented Read-Aloud endpoint, which is a ToS grey area, so it suits prototyping but not production. The open-source option is [BreezyVoice](https://huggingface.co/MediaTek-Research/BreezyVoice) (MediaTek, Apache-2.0, built specifically for Taiwanese Mandarin with polyphone control). It needs a GPU and should be run offline as a batch job.
- Ideally, have the teacher record a set of core vocabulary. Human audio is the best option and costs nothing.

**Recording and feedback, in tiers:**
1. **Record → playback → A/B with model audio** (MediaRecorder). This works everywhere, costs nothing and keeps data private.
2. **Tone contour visualization (client-side, $0).** [pitchy](https://github.com/ianprime0509/pitchy) (0BSD, McLeod Pitch Method, ESM) runs on Web Audio frames. Steps: convert Hz to semitones relative to the speaker's median, drop unvoiced and low-clarity frames, smooth, time-normalize, then plot against a template from the model audio's pitch track (better than Chao numbers alone). Score with DTW or correlation. Account for Taiwan-specific patterns: T3 is usually low-falling (21) without the final rise, plus 3-3 sandhi and 一/不 sandhi. This is reliable for single syllables and 2-syllable words, and less so for sentences.
3. **Azure Pronunciation Assessment.** **zh-TW is a supported locale** ([language table](https://raw.githubusercontent.com/MicrosoftDocs/azure-ai-docs/main/articles/ai-services/speech-service/includes/language-support/pronunciation-assessment.md)). It returns accuracy, fluency and completeness scores per word and phoneme. It is billed as speech-to-text. F0 gives 5 audio-hours/month, about 3,000–3,600 short attempts, which is enough for a class pilot. Standard pricing is about $1/audio-hour (check the current rate). Use the JS Speech SDK with short-lived tokens issued by a tiny serverless function (never put the key in the client). Prosody and some features are richer for en-US, so test zh-TW tone feedback quality before relying on it.
- **Web Speech recognition (`zh-TW`)** works as a free "did it understand you?" check. Chrome sends audio to Google, and Safari uses Apple servers. Firefox is not production-ready. Chrome's new on-device `processLocally` mode doesn't list zh-TW yet ([MDN](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally)). It is not a pronunciation grader because it auto-corrects toward likely words. Disclose the privacy implications and make it opt-in.

## 3. Writing practice

- **[Hanzi Writer](https://github.com/chanind/hanzi-writer)** (MIT; data under the Arphic Public License) offers animation and `quiz()` with per-stroke grading. Its callbacks are `onMistake`, `onCorrectStroke` and `onComplete` (which reports total mistakes), and it supports `showHintAfterMisses` and `leniency`. Map the result to an FSRS rating: 0 mistakes = Good/Easy, 1–2 = Hard, more = Again. A custom `charDataLoader` lets you serve your own (or patched) JSON.
- **Coverage:** the data comes from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi), which has ~9,000+ "most common simplified **and traditional**" characters, so the TOCFL/textbook vocabulary is covered. **Caveat:** stroke order largely follows mainland (GB) conventions, and some glyph shapes follow the PRC/Kai standard rather than Taiwan's 標準字體. Known Taiwan MOE differences include 忄 (Taiwan: left dot, right dot, then vertical), 里/裡, 必 and some 艹 and 方-type characters. A long-open issue also reports wrong stroke counts for 艹 in traditional characters.
- **[AnimCJK](https://github.com/parsimonhi/animCJK)** (Arphic PL + LGPL, updated May 2026) has a dedicated `svgsZhHant` set that references the Taiwan MOE standard, but it only has ~1,013 characters (roughly HSK 1–3) and no built-in quiz engine.
- **Recommendation:** use Hanzi Writer. Check the class's character list against the [MOE stroke-order site](https://stroke-order.learningweb.moe.edu.tw/) (常用國字標準字體筆順學習網) and keep a small JSON override set (hand-fixed stroke order, or borrowed from AnimCJK ZhHant) loaded through `charDataLoader`. Tell the teacher this caveat up front.

## 4. Other features and data

- **Zhuyin toggle (pinyin / zhuyin / both / off):** store a canonical numbered-pinyin syllable for each character and render either form. Pinyin↔zhuyin is a fixed ~410-syllable mapping. Write your own table, or use `zhuyin` (ISC) / `hanzi-to-zhuyin` (MIT) on npm. For vertical, textbook-style zhuyin beside characters, use the ButTaiwan **Bpmf** fonts ([bpmfvs](https://github.com/ButTaiwan/bpmfvs), OFL-1.1, on Fontsource: Bpmf Iansui, Bpmf Zihi Kai Std, Bpmf Huninn). They use IVS to select polyphone readings. Pages that use only `<ruby>` fall back to horizontal annotation.
- **Tone-colored pinyin/zhuyin:** use CSS classes `.t1`–`.t5` with a colour-blind-safe palette (Pleco-style: 1 red, 2 green/orange, 3 blue, 4 purple, 5 grey) and include tone marks so colour is never the only cue.
- **Pinyin generation:** [pinyin-pro](https://github.com/zh-lx/pinyin-pro) (MIT) is good, but its defaults are tuned to mainland readings. **Prefer MOE readings** for Taiwan (e.g. 星期 xīngqí, 頭髮 tóufǎ).
- **MOE dictionary:** [g0v/moedict-data](https://github.com/g0v/moedict-data) packages 重編國語辭典修訂本 (~160k entries with zhuyin, pinyin, definitions and examples; the concise dictionary includes audio references). The text remains © MOE under **CC BY-ND 3.0 TW**, while the format conversion is CC0. MOE has said ND covers only the text itself, not reformatting or using it in apps. You can display it with attribution, but don't edit the definitions.
- **[CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict):** ~125k entries with Traditional and Simplified forms, **CC BY-SA 4.0**. It includes "Taiwan pr." notes inside the definitions. Use it for English glosses. Any modified dictionary file you redistribute must also be CC BY-SA, but app code is unaffected.
- **Example sentences:** Tatoeba (CC BY 2.0 FR; filter for Traditional script and check for Taiwanese usage), MOE dictionary examples, and teacher-authored sentences, which are best for level control.
- **Word lists:** TOCFL vocabulary lists (華語文能力測驗, published by SC-TOP) for levelling. Check their terms before redistributing.

### Suggested build order
FSRS + recognition/recall cards → static TTS audio + zhuyin toggle → Hanzi Writer quizzes → pitch-contour tone trainer → optional Azure assessment behind a feature flag.
