# TCTrainer UI redesign plan

Date: 2026-11-04. Follow-up to `research/ui-accessibility-review.md` (findings L01-L04, L07, N01, N04, T01-T03 and redesigns 1, 2, 3, 5, 6). No app source was changed. This is a proposal with mock-ups for the owner to approve before any build.

## 0. How to read this

- Mock-ups are self-contained HTML files in `research/ui-redesign/` (open them in a browser; they follow the OS light/dark setting). They copy the real tokens from `app/src/index.css` (`--bg`, `--surface`, `--accent`, `--muted`, the system font stack, the 14 px radius, `.primary`/`.secondary` buttons, the tab bar). They are static pictures of intent, not working code, and the copy in them is a draft for the owner.
- Each mock-up has three screenshots: light 390 px (`-l390.png`), dark 390 px (`-d390.png`) and light 320 px (`-l320.png`), left to right in the tables below. The two taller screens (Study returning, Settings jump bar) are captured full height in the 390 light shot only.
- The mock-ups already use the colour fixes the review recommended (A03/A04: darker link blue, dark-mode button with dark text). Those are separate CSS tasks; they are not part of this plan's estimates.
- Effort is in agent-days (one coding agent working a day, including unit and e2e updates, not including the owner's review). Estimates assume the review's "Batch 1-4" quick wins are not blocking.
- All lesson wording ("Night market" and so on) in mock-ups is placeholder, not reviewed content.

Summary of what is proposed:

| # | Proposal | Effort | Owner decisions needed |
|---|---|---|---|
| 1 | 3-step intro + choice screen, works offline, replayable, short path for invite links, "Welcome back" path for people arriving on the new address | 3.5 d | Where Skip goes; invite-screen primary button |
| 2 | Settings becomes a list of 7 named groups, each opening its own short page (recommended), with a jump bar as the cheap alternative | 3 d (jump bar: 0.75 d) | List vs jump bar; where the weekly goal lives |
| 3 | One glossary (Lesson / Review / Tricky words / Practice), one filled button on Study, three labelled groups, new users see only "Start lesson" | 2.5 d | Label for weak words; keep the tab name "Study" |
| 4 | Teacher entry points while signed out, a "Your groups" first view with a 3-step checklist for admins, a "request teacher access" card for would-be teachers | 3 d (request queue +2 d) | How teachers request access; who is told |

Total about 12 agent-days, about 8 calendar days with three agents in parallel (section 6).

---

## 1. First-launch onboarding

### 1.1 Problem

Today the only first-run screen is `components/Landing.tsx`. It is about accounts, it opens with an email form, "Continue without an account" is a lower-weight secondary button under it, and it never appears when the device is offline or the server has accounts off. A new phone user gets no explanation of what the app is or how a lesson works (review L01, L02, N01).

### 1.2 Proposal

Four screens, all full-screen, large type (1.9 rem headings, 1.2 rem body, same system font), plain language, no jargon (no XP, mastery, zhuyin, hearts), one idea per screen, a visible "Step n of 3" and three progress dots:

| Screen | Content |
|---|---|
| Step 1: what TC Trainer is | A sample card (你好, nǐ hǎo, Hello). "Learn Traditional Chinese, a little each day." "Short lessons that teach you to understand, read, write and say real words." "It is free. Once you save a book, it works without internet." Link under Next: "Already use TC Trainer? Restore or sign in". |
| Step 2: how a lesson works | Four rows with a hanzi glyph each (the app already uses 聽 點 寫 說 style glyphs as icons): Listen (hear a word or a sentence), Tap (tap the right answer), Write (type or build the word), Speak (say it out loud, optional). "Wrong answer? No problem. Missed words come back later." |
| Step 3: an account is optional | "You can use everything without one. A free account lets you: keep your progress on your phone, tablet and computer; join a class group if your teacher gave you a code or link." "We only use your email to send you a sign-in code." |
| Choice | "How do you want to start?" Primary full-width 56 px button **Continue without an account**; secondary **Sign in with email**. Quiet line: "Teaching a class? Find out how to create a group" (see section 4). "Accounts are for ages 13 and up." |

Every step has **Skip** (top right) and **Back** (steps 2 and 3). Skip jumps to the choice screen, not into the app (recommended: it costs one tap and the account question is asked exactly once; the alternative, Skip = "Continue without an account", is faster but a person who skips never sees the account option. Owner question 1). **Sign in with email** opens the existing `SignIn` form (`components/AccountPanel.tsx`) on its own screen with a Back button, unchanged apart from its frame.

Mock-ups (light 390, dark 390, light 320):

| Step 1 | Step 2 | Step 3 |
|---|---|---|
| ![](ui-redesign/ob-1-l390.png) | ![](ui-redesign/ob-2-l390.png) | ![](ui-redesign/ob-3-l390.png) |
| ![](ui-redesign/ob-1-d390.png) | ![](ui-redesign/ob-2-d390.png) | ![](ui-redesign/ob-3-d390.png) |
| ![](ui-redesign/ob-1-l320.png) | ![](ui-redesign/ob-2-l320.png) | ![](ui-redesign/ob-3-l320.png) |

| Choice screen | Invite-link arrival | Welcome back |
|---|---|---|
| ![](ui-redesign/ob-choice-l390.png) | ![](ui-redesign/ob-invite-l390.png) | ![](ui-redesign/ob-welcome-back-l390.png) |
| ![](ui-redesign/ob-choice-d390.png) | ![](ui-redesign/ob-invite-d390.png) | ![](ui-redesign/ob-welcome-back-d390.png) |
| ![](ui-redesign/ob-choice-l320.png) | ![](ui-redesign/ob-invite-l320.png) | ![](ui-redesign/ob-welcome-back-l320.png) |

### 1.3 How it fits the existing code

Today: `App` wraps everything in `LandingGate`; `lib/landing.ts` holds the pure decision `shouldShowLanding` and the remembered choice `tctrainer.landing` (`'skipped' | 'signed-in'`, with a session fallback when storage throws).

Proposed state machine (replace the single `Landing` component by an `Onboarding` component; keep `LandingGate`, `landing.ts` and the `tctrainer.landing` key and their meaning):

1. **New key `tctrainer.intro`** (`{"v":1,"at":<ms>}`), "the intro has been seen or skipped". Same read/write/session-fallback helpers as `landing.ts` (put them in a new `lib/intro.ts`, with unit tests like `landing.test.ts`). `v` lets a future intro revision be shown once more if the owner ever wants.
2. **Show the intro when**: not `introDone`, no remembered landing choice, not signed in, no saved guided run and no local progress, and no pending invite (invites have their own path below). It is shown **regardless of network and of `accountsEnabled`**: steps 1 and 2 need nothing from the server. The server-dependent part is only the choice screen:
   - accounts on and online: choice screen as mocked;
   - offline, config unknown, or accounts off: step 3 is dropped when the cached `tctrainer.config` says accounts are off (2 steps, dots adapt), and the choice screen becomes a single primary "Start learning" with the line "You can add an account later in Settings" (only when the server is reachable and accounts are on). If the config arrives late the choice screen re-renders; the user never waits on a "Loading..." screen for the steps (today's `landing-wait` stays only for the choice screen).
3. **Completion**: finishing, skipping or choosing writes `tctrainer.intro` and, for "Continue without an account", `tctrainer.landing = 'skipped'`; after a successful sign-in `tctrainer.landing = 'signed-in'` exactly as today. Because the old key keeps its meaning, every reader of it (and every e2e seed that sets it) keeps working.
4. **Hand-off**: when the gate goes away focus moves to `main` (existing behaviour in `LandingGate`); the Study screen then shows its first-time state (section 3).

**Replay.** Settings > Help and about > "Replay the intro" (and a link at the bottom of the Help and guides page being added by another agent) mounts the same `Onboarding` component with `mode="replay"`: no choice screen (the last step's button reads "Done"), it never touches `tctrainer.landing` or `tctrainer.intro`, and focus returns to the Replay button on exit.

**Invite links (`#join=CODE`).** `lib/invite.ts` already stores the code (`tctrainer.invite`, one week) and removes it from the address bar. New behaviour for a signed-out, online visitor with a pending invite (shown even to someone who skipped earlier, as today): one **shortened screen** (mock "Invite-link arrival") with the generic banner exactly as today ("You've been invited to join a group. Sign in or make a free account, then you can join with one tap."; the group name is still not revealed), the sign-in form inline, a full-width secondary "Not now, continue without an account" (today's skip: also clears the invite), and a link "See how TC Trainer works (1 minute)". That link runs steps 1-3 and returns to this same screen, not to the choice screen. Here sign-in is the primary action; this deliberately inverts the owner's rule for the general choice screen because an invited person came to join a group, which needs an account (owner question 2). Any invite visit marks the intro as done, so it does not appear later. Signed-in visitors with an invite are unchanged (the Friends tab join card). Offline visitors with an invite get the app and the existing `InviteNotice` as today.

**Move notice and the new address (important).** Browser storage is per host, so every existing user who opens `https://tctrainer.app` looks brand new there (`CLAUDE.md`, "Two hosts"). Without care they would be shown an intro that explains an app they already use, with no hint that their progress is on the other host. Therefore step 1 carries "Already use TC Trainer? Restore or sign in", which opens the "Welcome back" screen: **Sign in with email** (progress comes back from the account), **Restore a backup file** (the existing `lib/backup.ts` flow, which the move notice already tells people to use), **Never mind, start fresh**. Choosing either of the first two marks the intro done. The `MoveNotice` itself lives in `AppMain`, below the gate, so on the old host it appears after the intro like any other notice and its copy and dismissal state (`tctrainer.moveNotice.dismissed`) are untouched. The existing users on the old host already have `tctrainer.landing` or progress, so they do not see the intro there.

**Existing users (migration).** Nothing runs on stored data. An existing user is detected as "not new" by any of: `tctrainer.landing` present, signed in, a saved guided run (`listRuns()`), or any row in the progress database (one cheap IndexedDB count, run in the same `useEffect` that already looks up saved runs). When detected, `tctrainer.intro` is written silently so the check is not repeated. Users who never saw the landing (offline first launch, accounts off) but have progress are covered by the progress check.

### 1.4 Keyboard and screen reader behaviour

- Each screen is a `<main aria-labelledby>` with an `h1` (`tabIndex=-1`); on every step change focus moves to that `h1` (same pattern as `Landing` today) so a screen reader announces the new heading, then reads on. "Step 2 of 3" is real visible text just above the heading and is the heading's `aria-describedby`, so it is announced once. The dots are `aria-hidden` (the text carries the information).
- DOM order equals visual order: Skip, heading, content, then Back / Next. Next is the only filled button on a step. Skip, Back, Next are real `<button>`s at 44 px or higher (mock: 48 to 56 px). No gesture-only navigation (no required swipe).
- Enter or Space activates; Escape does nothing on the steps (it must not dismiss the choice screen by accident); in Replay mode Escape exits like Skip.
- The sample card and hanzi glyphs are `aria-hidden` decoration with the meaning in the text; any Chinese that is read aloud carries `lang="zh-TW"`.
- Android system Back goes to the previous step (one `history.pushState` per step) instead of leaving the app; this is optional polish (0.25 d) and can be dropped.
- Reduced motion: no slide transition at all; a 200 ms fade only under `prefers-reduced-motion: no-preference` (same rule as `landing.css`).
- Large text and 320 px: the layout is a single column with the buttons pinned to the bottom of the screen; at 200% text the content scrolls and the buttons stay reachable (verified at 320 px in the mock-ups; real 200% to be tested with the review's method).
- Contrast: body text uses `--text` / `--muted` (5.2:1 or more on `--bg`); Next in dark mode uses dark text on the lighter red as in the mock-ups (4.97:1), which also needs the A03 fix to be shared with the rest of the app.

### 1.5 Open questions

1. Skip on a step: go to the choice screen (recommended) or straight into the app as "Continue without an account"?
2. Invite arrival: sign-in primary (recommended) or the same "Continue without an account" primary as the general screen?
3. Is "It works without internet once you save a book" acceptable on step 1? It is true only for books saved with the offline chips; the app does work offline for already-visited pages but audio needs saving.
4. Should the intro also appear once for existing users after a future revision (the `v` field supports it)? Default: no.
5. Copy review: every sentence in the mock-ups is a draft in plain English; the owner should approve wording (and decide whether Traditional-Chinese captions are wanted).

### 1.6 Effort, risks, compatibility

- **Effort 3.5 agent-days**: state machine and `lib/intro.ts` with tests 1; four screens and CSS 1; replay mode and Help/Settings hook 0.25; invite short path 0.5; Welcome back screen and wiring to backup/sign-in 0.5; update `e2e/lib/landing.mjs`, `invite.mjs` and any suite that asserts the old landing text 0.25.
- **Risks**: (a) the existing landing e2e suites assert exact strings and the order "form then skip" and must be rewritten; (b) detecting "new user" wrongly could show the intro to an existing user, so the progress/landing/auth/saved-run checks are all required and unit-tested; (c) a person on the new host with no backup sees the intro and the progress they expected is missing: the Welcome back link mitigates this but cannot remove it; (d) the choice screen cannot make a decision before the auth config resolves, so it needs a short "checking" state (at most a few seconds, or the cached config).
- **Compatibility**: `tctrainer.landing` unchanged; `tctrainer.invite` unchanged; one new key `tctrainer.intro` that older app versions ignore. Backups do not contain either key (they hold progress only), so restoring a backup on a new host correctly does not skip the intro unless Welcome back is used.

---

## 2. Settings reorganisation

### 2.1 Problem

`SettingsView.tsx` is one 3,200 px page with nine fieldsets (Pronunciation guide, Daily study, Reminders, Voice, Tone checking, Offline books, Account, Your data, and the owner-only Admins block inside Account). "Daily study" mixes audio, hearts, XP and the goal, and Daily goal is the fifteenth control. Fieldset legends are not headings, so there is no heading navigation. Account, which a second-device user needs, is near the bottom (review L07, L08, N04, A10).

### 2.2 Proposed groups (same for both options)

| Group (exact label) | What is in it today -> where it goes |
|---|---|
| **Account** | Account / sign-in / devices / sign out / owner Admins block. Later: the guided "Use on another device" card (L08). |
| **Daily goal and reminders** | Daily goal (answers per day), the weekly XP goal (today on the Progress screen, N04), Reminders and the notification prompt. |
| **Lessons and books** | New words per day, Hearts in guided lessons, Offline books (save/remove). |
| **Sound and speech** | Play audio when the answer is shown, Sound effects, Let other apps' audio keep playing, Voice (which voice), Tone checking (Speaking). |
| **Display** | Pronunciation guide (Pinyin, Zhuyin, both; with a one-line gloss of Zhuyin), Color syllables by tone, the sample. Later home for a text-size control (review redesign 7). |
| **Your data** | Download a backup, Restore from a backup file, Reset progress (the destructive one on its own, separated, with its own confirm text). |
| **Help and about** | "Help and guides" (the entry another agent is adding), "Replay the intro" (section 1), "For teachers" (section 4), privacy line, version/host. |

Seven groups, ordered by how often a learner needs them (Account first because it is the second-device and class-group door; Help last because there is also a "?" entry on Study if the owner wants one).

### 2.3 Option A: one page with a jump bar

![](ui-redesign/set-jumpbar-l390.png)

A sticky row of chips (Account, Goal, Lessons, Sound, Display, Data, Help) at the top of the existing page; each chip scrolls to its group and moves focus to that group's heading; sections become real `h2`/`h3`. Daily goal moves to the second section. About 0.75 agent-day, no change to navigation or state. Weaknesses: the page is still about 3,000 px, chips scroll horizontally (and at 200% text only three or four are visible), a screen-reader user still lands on a long page, and the destructive Reset stays on the same page as everything else.

### 2.4 Option B (recommended): a list, then one short page per group

| List | Detail (deep link to the daily goal) |
|---|---|
| ![](ui-redesign/set-home-l390.png) | ![](ui-redesign/set-detail-l390.png) |
| ![](ui-redesign/set-home-d390.png) | ![](ui-redesign/set-detail-d390.png) |
| ![](ui-redesign/set-home-l320.png) | ![](ui-redesign/set-detail-l320.png) |

The list rows are 64 px or taller, each with a name, a one-line live summary of its current state ("Goal: 10 answers a day. Reminders off", "Not signed in") and a chevron. A detail page has a "Settings" back button at the top (44 px or higher), an `h2` with the group name and the same controls as today in cards, saved instantly as today (no new Save buttons).

Why B: a person who has never used settings sees seven plain names, not 25 controls; the summary lines answer "what is it set to" without opening anything; each page is one phone screen or two; destructive actions are on their own page; it matches how the phone's own Settings app works. The cost is a navigation level and e2e churn (section 2.6).

### 2.5 Option comparison

| | A: jump bar | B: list then detail |
|---|---|---|
| Effort | 0.75 d | 3 d |
| Findability | Better than today, still long | Best; summaries show state |
| Screen-reader experience | Headings fix L07 partly | Short pages, one `h2` each |
| Deep links | Scroll + focus (already works) | Route + scroll + focus |
| Risk | Very low | Medium (view state, e2e) |
| Reversible | Yes | Yes, groups are shared with A |

Both options share the same group definitions and the same split of `SettingsView.tsx` into one component per group, so the work is not wasted: do the split plus section headings first (it is the A work, 1 d, shippable alone), then add the list shell (B, about 2 d more).

### 2.6 Behaviour

- **State**: `View` in `App.tsx` gets `{ name: 'settings'; page?: SettingsPage }` where `SettingsPage = 'account' | 'goals' | 'lessons' | 'sound' | 'display' | 'data' | 'help'`. No URL router is introduced. A `history.pushState` per detail page makes the phone's Back button return to the list.
- **Focus and scroll**: entering a page scrolls to top (`App` already does this on view change) and focuses its `h2` (`tabIndex=-1`, same pattern as the Friends code panel); going back focuses the list row that was opened. Tapping the Settings tab while on a detail page returns to the list.
- **Deep links**: `components/settingsFocus.ts` already holds `SETTINGS_FOCUS_KEY = 'tct.settingsFocus'` (sessionStorage), with the value `'daily-goal'` set by the Study strip's "Change goal". Keep the key and value working: `SettingsView` maps `'daily-goal'` to `page: 'goals'` and then focuses `#daily-goal` inside that page (mock detail shows the highlight only for illustration; the app should use its normal focus ring, not a dashed outline). Add `'account'` (Study sign-in nudges, Friends "Sign in to join"), `'backup'` -> `data`, and `'help'` as new values. Anything unknown opens the list.
- **The weekly goal** (today on Progress, "Change your weekly goal on the Progress screen" link in Settings) moves into "Daily goal and reminders", and Progress keeps one link "Change your goal" that deep-links there (N04). If the owner prefers the weekly goal to stay on Progress, the group simply links to it. Owner question 3.
- **Help and guides**: the agent adding it can ship it as a stand-alone row on today's page. When B lands it becomes the first row inside "Help and about" and the list shows one "Help and about" row. To avoid a merge fight the Help screen should be its own component with its own route (`{ name: 'help' }` or `page: 'help'`), opened from wherever; B only moves the entry.
- **Summaries** are pure functions of settings and auth state (one small tested module), not extra storage.
- **Confirmations** (restore, reset) use the pattern from review A02: when they open, scroll into view and focus their heading, or use a native `<dialog>` like Leave lesson. Do this in the Your data page as part of the move.

### 2.7 Accessibility notes

Each page has one `h1` (the app title stays the page `h1`), the group name as `h2` and card titles as `h3` (fixes A10); rows are `<button>`s in a `<ul>`, named by their title with the summary as `aria-describedby`; chevrons are `aria-hidden`; the back button's name is "Settings" (visible text equals name, 2.5.3); no horizontal scroll at 320 px or 200% text (checked at 320 px in the mock-ups; the long summary lines wrap with `overflow-wrap: anywhere`). Option A's chip bar needs `aria-label="Jump to a section"` and must not trap focus.

### 2.8 Open questions

1. A or B? (Recommend B, staged.)
2. Keep the group name "Account" first, or put "Daily goal and reminders" first because it is changed more often?
3. Weekly goal: move into Settings (recommended) or leave on Progress?
4. Should "Reset progress" live on the Your data page only, or also behind a second confirm that requires typing a word? (Mock-ups do not change the confirm.)

### 2.9 Effort, risks, compatibility

- **Effort**: A 0.75 d; B 3 d total (component split 1, list shell + routing + focus 1, summaries and deep-link map 0.5, e2e rewrite 0.5).
- **Risks**: 14 e2e suites mention Settings and several drive controls on the single page (`account.mjs`, `twodevice.mjs`, `homegoal.mjs` and similar). They must first navigate to the group (a helper `openSettings(page, 'goals')` in `e2e/lib` keeps the churn small). Conflict with the agent adding "Help and guides" in `SettingsView.tsx`: sequence them (section 6). Hardware Back handling is easy to get subtly wrong (double entries); test it.
- **Compatibility**: no stored data changes. `tctrainer.settings` (the settings JSON) and the sessionStorage deep-link key are unchanged. Nobody's preferences move.

---

## 3. Study screen simplification

### 3.1 Problem

The Study screen offers five overlapping ways to practise and six words for roughly the same thing: Guided, Review, Practice, Quiz, Exercises, Weak words (review L03). The tab is called Study and so is its `h2`; chips say "Practice more" where they mean "nothing due"; XP, levels and goals are explained before a new learner has done anything (L02); the lesson checkboxes have no explanation (L04).

Today's routes (from `Home.tsx`, `StudyCarousel.tsx`, `GoalSlide.tsx`, `Lesson.tsx`): (1) the swipe strip's Start/Continue/Practice buttons; (2) the strip goal slide's Speaking and Writing buttons; (3) "Review due words" and "Practice weak words"; (4) the `h2 Study` list of five exercises (Pinyin quiz, Meaning quiz, Speaking, Writing, Flashcards); (5) a "Guided" button on every lesson row; plus practice buttons on the lesson page.

### 3.2 Glossary (exact UI labels)

| Concept | Use this word | Where it appears | Retire |
|---|---|---|---|
| The step-by-step lesson with audio (listen, tap, write, speak) | **Lesson** (verbs: Start lesson, Continue lesson, Do again) | strip, lesson rows, lesson page, Help | Guided, Guided lesson, Start guided lesson |
| Words due today, spaced repetition | **Review** ("Review 12 due words"; empty: "All caught up. Next review tomorrow") | Review group, Help | Review due words, "due" as a noun in buttons |
| Words you often miss | **Tricky words** ("Practice 4 tricky words") | Review group | Weak words, tricky card, leech (internal only) |
| A flashcard drill on one skill | **Practice** (group heading "Practice by skill"; items named by the skill: Pinyin, Meaning, Speaking, Writing, Flashcards) | Practice group | Quiz, Exercise(s), "Study" as a section heading, "Practice more" |
| "Nothing left in this drill today" | **Caught up** (chip) | Practice rows | Practice more |
| Whole word set of a lesson | "Practice these words" (lesson page) | lesson page | "Practice all 21 words" |
| Group lessons (Friends focus) | "This week's lessons" and **Lesson** (never "chapter") | Friends | Chapter, Focus |

Tab and screen name: keep **Study** as the tab (least change; "Learn" was the review's alternative, owner question 2). The duplicate is fixed because the `h2 Study` becomes "Practice by skill". "Mastery", "Seedling" and the six levels are the Progress screen's business and are deliberately out of scope here (review L06).

### 3.3 Hierarchy

1. **One primary action: Continue (or Start lesson).** It is the filled button on the first slide of the swipe strip and the only `.primary` on the screen. Everything else is `.secondary` or a row.
2. **Review group** (the Due and Weak controls the owner placed under the strip): one card titled "Review" with two rows, "Review 12 due words" and "Practice 4 tricky words", counts as tags (text, not colour only), and one sentence explaining both. When nothing is due the card collapses to one line ("All caught up. Next review tomorrow") instead of two disabled buttons.
3. **Practice by skill**: the five drills as compact rows (name, one-line description, count tag). The strip's goal slide no longer carries Speaking/Writing buttons (they duplicate this list); it keeps the goal numbers and "Change goal".
4. **Lessons**: the book list. Each row's button says what it does (Start / Continue / Do again) instead of "Guided"; the tick-box sentence reads "Words from ticked lessons are used in Review and Practice", and the colour legend sits next to the bars rather than at the end of the page (L04). The "Save offline" chip moves out of `<summary>` (A06, separate task).

Respected decisions: the swipe strip with its four slides (focus, continue, today's goal, practise a previous lesson; the last slide's button reads "Do this lesson again"), Due and Weak under the strip, one XP box on top, the streak beside the brand (now with words: "5-day streak", N03).

Route count after the change: strip (1 primary), Review group (2), Practice rows (5, one section), lesson rows (1 per lesson). The goal-slide duplicates and the second "Study" list heading are gone.

### 3.4 First-time versus returning

| | First-time (no history) | Returning |
|---|---|---|
| Streak chip | Hidden until the first completed lesson day (nothing to show; the brand sits alone) | "5-day streak" beside the brand |
| XP box | A compact "Your first lesson" box with the ring at 0 and one sentence; no "About 500 XP would suit you", no level names | The existing XP box (ring, week, goal) |
| Strip | One slide: "Start here: Book 1, Lesson 1" with "Start lesson" (56 px) | Four slides as today |
| Review group | Not shown. A one-line hint: "Review and practice appear here after your first lesson." | Shown when anything is due or tricky, or any lesson is done |
| Practice by skill | Not shown | Shown after the first completed lesson |
| Lessons | Book 1 first, Start buttons, "Other books: see all books" | All books, with states |
| Tab bar | Study, Progress, Settings | adds Friends when signed in |

"No history" = no completed lesson and no review rows. The rule is computed from the existing progress data; it is not stored, so it cannot go stale.

Mock-ups:

| First-time | Returning (full height) |
|---|---|
| ![](ui-redesign/study-new-l390.png) | ![](ui-redesign/study-returning-l390.png) |
| ![](ui-redesign/study-new-d390.png) | ![](ui-redesign/study-returning-d390.png) |
| ![](ui-redesign/study-new-l320.png) | ![](ui-redesign/study-returning-l320.png) |

(The returning mock shows the dark and 320 px versions at viewport height only.)

### 3.5 Accessibility notes

One `h2` per group (Review, Practice by skill, Lessons) so heading navigation works (A10); counts are text ("12 due"), never colour alone; the swipe strip needs the `inert`/`aria-hidden` handling on off-screen slides from A08 or the new first-time state's single slide sidesteps it; buttons keep 44 px or more; the streak chip carries visible words; "Caught up" is text. Order in the DOM equals visual order, so a keyboard user meets Continue first.

### 3.6 Open questions

1. Label for weak words: "Tricky words" (used in the mock-up and already in the app's wording) or "Trouble words" (review suggestion)?
2. Keep the tab name "Study" or rename it "Learn"?
3. Hide Review and Practice entirely for first-time users (recommended) or show them disabled with an explanation?
4. Should "Practice by skill" be collapsed behind a disclosure for returning users to shorten the page (about 330 px saved)? Recommendation: leave it expanded; five short rows are less costly than hiding them.
5. Keep the ticked-lessons checkboxes at all? A later redesign could replace them with an "Include in my practice" switch per book; out of scope here.

### 3.7 Effort, risks, compatibility

- **Effort 2.5 agent-days**: copy and label changes with a central strings module 0.5; hierarchy and first-time rules in `Home.tsx`, `StudyCarousel.tsx`, `GoalSlide.tsx` 1; lesson row button and legend move 0.5; e2e updates 0.5.
- **Risks**: nine e2e suites (`home.mjs`, `homegoal.mjs`, `lesson.mjs`, `mastery.mjs`, `account.mjs`, `twodevice.mjs`, `board.mjs`, `invite.mjs`, `landing.mjs`) match the old strings ("Review due words", "Practice weak words", "Guided lesson", "Pinyin quiz"); gather every label into one module so the next rename is one edit. Hiding sections by history must not hide Review from a person who restored a backup (the rule uses real data, so it will not). Renaming "Guided" will make some people look for it: the Help glossary page should mention both words for a release or two.
- **Compatibility**: no storage change. Exercise ids (`pinyin`, `meaning`, ...) stay the same; only `name` and `description` in `lib/exercises.ts` change.

---

## 4. Teacher entry point

### 4.1 Problem

The Friends tab appears only when the server has the leaderboard on **and** the learner is signed in (`showFriendsTab`, `App.tsx`). A teacher who has not signed in sees nothing about groups; the landing says only "an optional friends leaderboard" (T01). When an admin does arrive, the first card is the learner's "Join with a code" with nickname and emoji, and "Create a group" is below the fold (T02). Group tools sit under the board (T03). A would-be teacher who is not yet an admin sees the learner view and no way to ask. Today, admins are made by the super admin (owner) typing an email in Settings > Account > Admins (`AdminsSection.tsx`); an address that has not signed up yet becomes an admin at its first sign-in.

### 4.2 Proposal

**a) Signed-out entry points (new "For teachers" page).** A page titled "For teachers" explains in three steps (Sign in, Ask for teacher access, Create a group and share the link) and has one button, "Sign in as a teacher", which opens the normal sign-in form. It is reachable from: the intro's choice screen ("Teaching a class? Find out how to create a group"), Settings > Help and about > For teachers, the Settings > Account page when signed out. No link is added to the Study screen (it stays quiet for learners). The page states the privacy promise ("Students see only a nickname, emoji and weekly points. Never their email.").

| For teachers (signed out) |
|---|
| ![](ui-redesign/teach-signedout-l390.png) ![](ui-redesign/teach-signedout-d390.png) ![](ui-redesign/teach-signedout-l320.png) |

**b) Signed in but not an admin: ask for access.** The Friends tab stays the learner's page (Join with a code first) with a quieter second card, "Are you a teacher?", which shows the signed-in address and a button "Ask for teacher access". v1 opens a prefilled email to the owner (`mailto:` with the address and group-tool request in the body; no new server code). When access is granted the card disappears by itself the next time `/me` returns `canCreateGroups`.

| Not yet a teacher |
|---|
| ![](ui-redesign/teach-request-l390.png) ![](ui-redesign/teach-request-d390.png) ![](ui-redesign/teach-request-l320.png) |

**c) Admin: Friends opens on "Your groups".** For anyone with `canCreateGroups` (group admin, owner, super admin) the Friends tab leads with **Your groups**, not the learner's join form. With no group yet, a three-step checklist replaces the empty "No groups yet": (1) **Create a group** (name field and button inline; the form from `CreateForm` reused), (2) **Share the invite link** (the link `tctrainer.app/#join=CODE` shown in full with Share link and Copy link, reusing the existing code-panel behaviour and focus), (3) **Choose this week's lessons** (optional; opens the existing weekly-focus editor, renamed "This week's lessons"). The learner "Join with a code" form is demoted to a link ("Join a different group with a code"). Once a group exists and the checklist is done or dismissed, "Your groups" shows each group as a card: name, member count, how many practised this week, reported-names count, **Share invite link** and **Manage group** side by side, this week's lessons line, and the board underneath (admins no longer scroll past the board to find tools; this is review redesign 5, phase 1, without moving the member list yet).

| First run (checklist) | Running group |
|---|---|
| ![](ui-redesign/teach-first-l390.png) | ![](ui-redesign/teach-active-l390.png) |
| ![](ui-redesign/teach-first-d390.png) | ![](ui-redesign/teach-active-d390.png) |
| ![](ui-redesign/teach-first-l320.png) | ![](ui-redesign/teach-active-l320.png) |

**Checklist state.** Step 1 and step 3 are derived from server data (a group exists; a weekly focus is saved). Step 2 has no server signal, so "shared" is a local flag (`tctrainer.teacher.shared`, per device) set when Share or Copy is tapped; losing it only shows the step again. The checklist hides itself when all three are done and has a "Hide this" link.

**Vocabulary.** "Lesson" everywhere (not "chapter"), "This week's lessons" (not "weekly focus"), "New code (old link stops working)" for rotate code, the Friends header button renamed from "Settings" to "My name and groups" (T03, T04, T05).

**Tab visibility (alternatives).** (i) Keep today's rule (tab only when signed in); signed-out teachers use the links in (a). Recommended: the tab bar stays at three tabs for learners and nothing is added for the majority. (ii) Always show a Friends tab; when signed out it explains and offers sign-in (review N02/redesign 6). More discoverable, but adds a fourth tab for every learner who will never use it; revisit after the account stats are known. Owner question 2.

**How someone becomes an admin.** Unchanged server model: the super admin (owner) adds an email in Settings > Account > Admins; if that address has not signed up, it becomes an admin at its first sign-in. The new part is only the request path (b). Options: (1) `mailto` v1 as above, 0.25 d, the owner reads email and adds the address by hand; (2) an in-app request: `POST /api/admin-requests` (rate limited, one open request per account), a small D1 table (`worker/migrations/`, applied by hand per `CLAUDE.md`), a "Requests" list with Approve/Decline in `AdminsSection`, +2 d; (3) self-serve group creation for any signed-in adult with limits (no owner step; changes the moderation model, since reports go to the group owner, so it needs an owner policy decision). Recommendation: (1) now, (2) only if requests become frequent.

### 4.3 Accessibility notes

The checklist is an ordered list (`<ol>`); each item states its status in text ("Done: Class 3B"), and the done tick is a drawn mark plus the word "Done", not colour alone; the current step is marked with a heavier border and "aria-current=step". Progress text ("1 of 3 steps done") is a polite live region updated when a step completes. Share uses the native share sheet with Copy as the fallback, both labelled; after Share or Copy a polite status says "Link copied". The invite link is selectable text, wraps, and is in a labelled `<code>`. Focus after creating a group moves to the new step 2 heading, as the existing code panel does. All buttons 44 px or more. The signed-out page uses `h1`/`h2` order and no icon-only controls.

### 4.4 Open questions

1. Whom do would-be teachers email, and may the app show that address? The mock-up says "the owner". The address or a contact form is needed.
2. Keep Friends hidden when signed out (recommended) or always show it?
3. Is the owner willing to approve every teacher by hand? If more than a handful per month are expected, build the in-app request queue.
4. May any signed-in adult create a group (self-serve), or must teaching stay owner-approved?
5. Should "ask for access" also be offered to a signed-out user (so they do not need an account first)? Recommended no: the admin grant is by account email.

### 4.5 Effort, risks, compatibility

- **Effort 3 agent-days**: signed-out "For teachers" page and links 0.5; admin "Your groups" view and checklist 1.5 (mostly recomposing `Leaderboard.tsx` pieces: `CreateForm`, code panel, focus editor, Manage group button); request card with `mailto` 0.25; copy renames and e2e (`board.mjs` and friends) 0.75. In-app request queue adds 2 d (Worker route, D1 migration, tests, Admins UI).
- **Risks**: `Leaderboard.tsx` is large and the board e2e suites use the fake backend (`e2e/lib/board.mjs`), so the new first view needs fake-backend fixtures (admin with no group, admin with a group); the "shared" flag is per device; the real server behaviour for requests was not exercised.
- **Compatibility**: no server change in v1; `me.canCreateGroups` already drives it. New local key `tctrainer.teacher.shared` only. Existing admins with groups skip the checklist because a group already exists.

---

## 5. Cross-cutting notes

- **Accessibility baseline**: the mock-ups assume the review's quick wins (44 px targets, dark-mode button contrast, heading levels, `aria-label` and `aria-current` on the tab nav). Do those first or in the same pull requests; otherwise the new screens would inherit the old defects.
- **Strings**: do a single copy module (`lib/labels.ts`) for the glossary terms and the screens' headings before the renames, so e2e text matches are one edit.
- **Help content**: the Help guides page (other agent) should repeat the glossary and tell teachers what the checklist does; lesson-related wording in it is unreviewed AI text and should be flagged for the owner's proofreading as the repo rules require.
- **Not covered here**: a text-size setting, forced-colors, the "Use on another device" guided card (L08), a separate "Manage group" screen with members/codes (redesign 5, later phase).

## 6. Recommended implementation order

Dependencies: the glossary (3) feeds copy everywhere; the Help screen (other agent) must exist before Settings B moves its entry and before the intro's Replay and the "For teachers" page link to it; Settings B and the intro both touch `App.tsx` (view type, gate) but in different spots.

| Wave | Work | Effort | Can run in parallel with |
|---|---|---|---|
| 0 (first, serial) | Owner approves glossary and wording (sections 3.2, 4 vocabulary); create `lib/labels.ts` and apply the label renames (including "chapter" to "Lesson") with e2e string updates | 0.5 d | nothing (it touches many files; do it alone, fast) |
| 1 (parallel, three agents, disjoint files) | **1A** Onboarding (`Landing.tsx`, `landing.ts`, new `intro.ts`, `landing.css`, `App.tsx` gate). **1B** Study simplification (`Home.tsx`, `StudyCarousel.tsx`, `GoalSlide.tsx`, `exercises.ts`). **1C** Teacher "Your groups" view and checklist (`Leaderboard.tsx` and its model) | 3.5 + 2.5 + 2 = 8 d total, about 3.5 d elapsed | Each other; the Help agent |
| 2 (after the Help agent merges) | **Settings** B (split, list shell, routing, deep links, e2e helper); then wire "Replay the intro" and "For teachers" into Help and about | 3 d | Teacher part (b)/(a) below |
| 2 (parallel with Settings) | Teacher "For teachers" page, signed-out links, request card (needs only the Help route and the intro's choice-screen link) | 1 d | Settings |
| 3 (optional) | Account "Use on another device" card (L08); in-app teacher request queue; text-size control | per owner | anything |

Staging inside Settings if the owner wants an early win: ship Option A (headings, Daily goal second, jump chips, 0.75 d) in wave 1, then convert to B in wave 2 reusing the same group components.

Total about 12 agent-days; about 8 elapsed days with three agents, because wave 1 is parallel and wave 2 is parallel. Each wave is a separate pull request series, and every wave ends with `npm run gate`; waves 1A and 2 change flows that the e2e `landing`, `invite`, `account` and `twodevice` suites cover, so those suites must be updated in the same commit.

## 7. Everything the owner needs to decide, in one list

1. Intro: Skip goes to the choice screen (recommended) or into the app?
2. Intro: on an invite arrival, sign-in is primary (recommended) or "Continue without an account"?
3. Intro: confirm the "Welcome back / Restore" path for people landing on the new address.
4. Settings: A (jump bar) or B (list and pages, recommended)? Weekly goal into Settings?
5. Study: "Tricky words" or "Trouble words"; tab stays "Study" or becomes "Learn"; hide Review/Practice for first-timers (recommended)?
6. Teachers: contact address for access requests, mailto v1 or in-app queue, Friends tab hidden when signed out or always shown, self-serve group creation yes or no?
7. Copy: approve (or edit) the wording in every mock-up; any Traditional Chinese captions wanted?

## 8. Files

- Plan: `research/ui-redesign-plan.md`
- Mock-ups (HTML) and screenshots (PNG): `research/ui-redesign/` (`ob-1`, `ob-2`, `ob-3`, `ob-choice`, `ob-invite`, `ob-welcome-back`, `set-home`, `set-detail`, `set-jumpbar`, `study-new`, `study-returning`, `teach-signedout`, `teach-request`, `teach-first`, `teach-active`; each as `.html` plus `-l390.png`, `-d390.png`, `-l320.png`).
- Source read for this plan (not changed): `app/src/App.tsx`, `components/Landing.tsx`, `lib/landing.ts`, `lib/invite.ts`, `components/SettingsView.tsx`, `components/settingsFocus.ts`, `components/Home.tsx`, `lib/exercises.ts`, `components/Leaderboard.tsx`, `components/AdminsSection.tsx`.
