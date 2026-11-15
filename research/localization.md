# Localization: an interface in Traditional Chinese (Taiwan)

Status: **phase 1 shipped** (2026-11-15). This note says what localizing TC Trainer means, what is done, and the plan for the rest.

## Goal and scope

* A learner can choose **App language: English / 繁體中文（台灣）** (Settings → Display). Immersion: learners who are ready can
  run the whole app in Chinese; Taiwanese teachers and parents can use it in their own language.
* **What changes:** menus, buttons, headings, help text, messages, the Help guides (separate manifest, see the guides README).
* **What does not change:** lesson content (book words, dialogues, the English meanings and grammar notes are part of the
  course: an English-speaking learner studies Chinese with English explanations). A future "explanations in Chinese" option
  would be a separate content project, not interface localization.
* Language: Mandarin as written in Taiwan, Traditional characters, Taiwan vocabulary (設定 not 设置/設置, 影片 not 視頻,
  帳號 not 賬戶, 登入 not 登錄, 資料 not 數據, 網路 not 網絡, 軟體 not 軟件). Full-width punctuation in Chinese sentences.
  **All Chinese copy is AI-written and has not been proofread by the owner** (same rule as the English copy).

## How it works (lib/i18n.ts)

* The language is a setting (`uiLang: 'en' | 'zh-TW'`, local to the device, not synced). `LANG` is read **once at start-up**
  straight from localStorage; label modules pick their words at import time, so the hundreds of components that import
  labels need no change. Switching saves the setting and reloads the app (a one-second restart, acceptable for a setting
  that is changed once). `<html lang>` follows (`zh-Hant-TW` / `en`) so screen readers switch voice.
* `L(en, zh)` wraps a labels object: the Chinese object must have the same keys and function signatures (TypeScript checks
  it through `Localized<T>`). `tr(en, zh)` is for one-off strings inside components.
* Plurals: Chinese has none (`${n} 課`, `${n} 個字`), so English plural helpers simply have a Chinese branch.
* Tests and the e2e suites run in English (the default); `i18n.test.ts` loads the labels in a Chinese run and checks that
  nothing is blank; the `settings` e2e suite switches to Chinese and back.

Why not a library (i18next, FormatJS)? Two languages, no runtime switching, no pluralization or translator workflow yet:
a 60-line module with compile-time key checking is enough, adds no dependency and keeps the bundle the same size. If a third
language or professional translators arrive, move the strings to JSON message catalogs (ICU format) then; the `L`/`tr` call
sites map one-to-one onto message ids.

## Phase 1 (done)

`lib/labels.ts` (tabs, Study parts, tool list, Camera, Handwriting, read-out, Dictionary, terms, buttons, headings, weekly
lessons, teacher words, settings page titles), the Settings list and its summaries, the Settings pages for goals, lessons,
sound and display, the Help list and guide pages, the Study strip (continue, practice, weekly lessons, today's goal), the XP
box labels, the header link.

## Phase 2 (next): the rest of the interface, screen by screen

Rough count: about 50 components still have English text inline. Order by how often a learner sees them:

1. Study: Home review/practice/lesson lists, lesson page, flashcards and practice exercises (common.tsx verdicts, "Next",
   "Show answer", "Comes back in ..." via `describeInterval`), Writing and Speaking exercise text, SpeechResult.
2. Guided lessons: StepFrame / FeedbackSheet ("Correct!", "Not quite", "Answer:"), every step's prompt, hearts, Summary,
   Out of hearts, Teach.
3. Progress view, XP model texts (`xpView.ts`, `goal.ts` summaries, level names), mastery labels.
4. Account and sign-in, sync messages, backup/restore, notifications and reminder text (the reminder notification text is
   sent by the Worker's push job: needs the language on the server, store it with the push subscription).
5. Friends / leaderboard, admin and super-admin tools (`ADMIN`, `SUPER`, `TEACHER_ACCESS` labels), feedback view.
6. Onboarding / landing / intro screens, update dialog, move notice, changelog ("What's new" needs a Chinese text per entry:
   add an optional `zh` field to `changelog.json` entries).
7. Dates and numbers: `Intl.DateTimeFormat(LANG)` and `toLocaleString(LANG)` wherever dates are formatted by hand.
8. Worker-generated text (emails: sign-in code mail; push notifications) in the account's language.

Each step: move the strings into `labels.ts` (or `tr`), keep English byte-identical so e2e stays green, add a Chinese check
to the suite that owns the screen. A lint check that flags new English text in JSX outside `tr`/labels can come once most
screens are done.

## Risks

* Layout: Chinese is shorter in characters but taller glyphs; the one-screen layouts (`useFit`) adapt. Buttons with
  fixed widths need a look at 320 px in Chinese (add Chinese screenshots to the layout suites as screens are done).
* Mixed screens during phase 2 (some English left). The Display note says so plainly.
* The help videos show the app's screens: the Chinese guides should be recorded with the Chinese interface once the screens
  they show are translated (guides/README.md).
