# TCTrainer UI accessibility and usability review

Date: 2026-11-04. Scope: the built app (`app/dist`, served by `e2e/lib/server.mjs`), driven with puppeteer. No app source was changed.
Screenshots referenced below are in `research/ui-review/` (25 small PNGs, 390 px wide unless the name says otherwise).

## 1. Method and limits

- **Automated**: axe-core (installed only in a throwaway temp folder, not in any package.json or lockfile) with tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa and best-practice, run against about 50 screens and states: first-launch landing (with and without an invite), Study (every carousel slide), lesson list, lesson page, a guided lesson played through (teach text, dialogue, vocab, vocab-choice, match-pairs, write-word, listen-pick, cloze, word-order, comprehension, translate-choice, right and wrong feedback sheets, summary), flashcard/Pinyin/Meaning/Speaking/Writing exercises, Review "All done", Progress, Settings (signed out and signed in), Friends (join, create, code panel, board, report confirm, admin tools, members, member panel, rename, weekly focus, Friends settings, invite card), move notice, offline.
  Configurations: 390 and 320 px wide, light and dark, plus 200% text size (root font-size 200%, emulated) at 390 and 320 px. Friends/admin screens used the repo's fake backend (`e2e/lib/board.mjs`), so real server behaviour was not exercised.
- **Scripted keyboard checks**: Tab order and focus-indicator presence on Study, the guided lesson, the Leave-lesson dialog (trap, Escape, focus restore), Chromium accessibility-tree snapshots of the flashcard, heading/landmark/lang inventories, touch-target and overflow measurement for every audited state, and my own contrast calculations for the colour tokens.
- **Manual**: I looked at the screenshots and walked the persona tasks in code and UI.
- **Not done**: no real screen reader (NVDA, VoiceOver, TalkBack) was run; "screen reader" findings come from the Chromium accessibility tree and ARIA semantics and should be confirmed on a device. No real microphone, no real server.
- axe has no way to judge copy, so all wording and flow findings are manual judgement.

## 2. Scorecard

Scale: 1 (poor) to 5 (excellent).

| Area | Score | One-line reason |
|---|---|---|
| Automated accessibility (axe) | 4 | Very few violations for an app this size: contrast, nested interactive, heading order, a few names. Landing, Friends board and most steps are clean. |
| Keyboard operability | 4 | Visible 3 px focus ring everywhere, native `<dialog>` for Leave lesson, Escape works, focus is moved sensibly after steps. Weak spots: global single-key shortcuts, non-modal dialogs that do not take focus. |
| Screen reader semantics | 3 | Good live regions, labelled tables, labelled groups. One serious hole: the revealed flashcard answer is hidden inside a `role="button"`. |
| Low vision (zoom, contrast, dark) | 3.5 | Everything reflows at 200% text with no sideways scroll, rem-based type, dark mode exists. Dark-mode primary buttons fail contrast; there is no high-contrast or forced-colors support outside one file. |
| Colour independence | 4 | Tone colours have tone marks, right/wrong has symbols, "(You)" is text, tiles have glyphs. Progress bar legend is colour-only. |
| Motor / touch targets | 3 | Main actions are 44 px+. Tab bar is 41 px; checkboxes, dots, play buttons, offline chips, links are 26 to 40 px. |
| Reduced motion | 4.5 | `prefers-reduced-motion` handled in carousel, confetti, XP, sheets, spinner. |
| Learner clarity (non-tech-literate) | 2.5 | Strong primary button, but jargon (mastery, XP, Seedling, weak words, guided, zhuyin), many overlapping practice routes, a long Settings page, no help and no real onboarding. |
| Teacher/admin clarity | 3 | Task completion is short (3 to 6 taps) and well labelled, but features are hidden below the board, vocabulary is inconsistent (chapter vs lesson) and there is no teaching guidance. |
| Information architecture | 2.5 | Tab bar is clear, but Study mixes five different "start practising" routes, and Settings is one 3,200 px page with 9 sections. Two things called "Settings" exist in Friends. |

## 3. Findings

Severity: P0 blocks a user group from doing a core task; P1 serious barrier or likely to strand a user; P2 real friction or a WCAG AA miss with a workaround; P3 polish.
Effort: S under half a day, M about a day, L multi-day.
Persona: L = learner (not tech literate), T = teacher/admin, A = assistive-tech/keyboard/low-vision/motor/cognitive.

### 3.1 Accessibility (A)

| ID | Sev | Persona | Screen | Evidence | Why it matters | Recommended fix | Eff | WCAG 2.2 |
|---|---|---|---|---|---|---|---|---|
| A01 | P0 | A | Flashcards (Review) after "Show answer" | `.card` is `<div role="button" tabindex="0" aria-label="Card">` and contains the revealed hanzi, pinyin, English and a nested Play button. Chromium AX tree after reveal: button "Card" with only the child "Play audio"; the answer text is not in the tree. axe also reports `nested-interactive` and `label-content-name-mismatch` here. See `review-flash-revealed-l390.png`. | A screen reader user cannot read the answer they have just revealed, so Flashcards (the "Recognition/Recall/Listening" drill) cannot be used non-visually. The nested button also breaks activation. | Make the card a plain container (`role="group"`), keep "Show answer" as the one button (it already exists below), drop the `role=button` and `onClick` on the card, or move the tap handler to a real button that does not wrap the answer. Put the answer in a `role="status"` region or move focus to it on reveal. | S | 1.3.1, 4.1.2, 2.1.1 |
| A02 | P1 | A, L | Settings > Your data > Restore from a backup | After choosing a file, a `role="dialog"` block (no `aria-modal`) is inserted at the very bottom of the long page. Focus stays on `<body>`, the page does not scroll to it (screenshot `restore-dialog.png` is the view the user keeps after picking a file). A screen reader announces nothing; a sighted user sees nothing happen. Same pattern for "Reset progress" (cloud choice). The destructive text ("replaces all progress") is only reachable by scrolling. | The user thinks the restore did nothing or fails to find the confirmation; a keyboard user is not moved to it. A key task (restore from backup, also needed for the host move). | When the confirmation appears: scroll it into view and move focus to its heading (`tabIndex=-1`), as the Friends code panel already does. Or use a native `<dialog>` like Leave lesson. | S | 2.4.3, 4.1.3, 3.2.2 |
| A03 | P1 | A | All screens, dark mode | Primary buttons use white on `#e5564d`: 3.63:1 (needs 4.5:1). axe flags it on Send code, Start, Continue, Show answer, Save, Practice this chapter, move notice buttons, guided Continue and Play all, in every dark run. I computed dark text `#171614` on that red at 4.97:1. | Every main call-to-action in dark mode is below AA for 16 px text. Low-vision and older users are the group most likely to use dark mode in the evening. | In dark mode use a darker red for button backgrounds (about `#c0392b` or darker gives 4.5:1 with white), or dark text on `#e5564d`. Keep `--accent` for text/focus rings only. | S | 1.4.3 |
| A04 | P2 | A | Study, Progress, Settings | Blue text links `#2a78d6` on white: 4.41:1 ("Set a goal", "Change goal", "Change your weekly goal on the Progress screen", "Not now"). | Just under AA, small text. | Darken to about `#1f6bc4` (>= 4.5:1). | S | 1.4.3 |
| A05 | P2 | A | Lesson page, Settings sample, guided vocab | Tone 2 colour `#c77700` is 3.46:1 on white and 2.93:1 on the tinted card; the "learning" status chip `#b26a00` on `#efece4` is 3.59:1; wrong-answer sheet note 4.16:1. | Pinyin is the core content, so a failing tone colour is on text people must read. Tone marks carry the meaning too, which limits the harm. | Darken tone-2 and `--hard` (about `#9a5b00`), darken `--muted` on the red-tinted sheet. | S | 1.4.3 |
| A06 | P2 | A | Study: lesson list (every book) | `<summary>` contains the "Save offline" `<button>`. axe `nested-interactive` (serious) on all five books. Screen readers may not expose the button, and pressing Enter/Space on the chip versus the summary is ambiguous. | Offline saving is the one thing a user in a patchy-signal area needs; hiding it from some AT hurts them. | Move the chip out of `<summary>` (put it on its own row under the summary). | S | 4.1.2 |
| A07 | P2 | A | Tab bar (every screen) | `<nav class="tabs">` has no accessible name. Only Progress and Friends set `aria-current`; Study and Settings do not, so a screen reader user cannot tell which tab is current. Study is also marked "active" on lesson pages. | Orientation. | `aria-label="Main"` on the nav; `aria-current="page"` on whichever tab is active. | S | 1.3.1, 4.1.2 |
| A08 | P2 | A | Study carousel | Off-screen slides stay in the tab order and the accessibility tree: Tab from slide 1 goes to "Speaking", "Writing", "Change goal" of slide 2 and the carousel scrolls under the user. The slide is announced only as "2 of 2". There is a good arrow/dot/arrow-key system, but nothing hides inactive slides. | Keyboard and screen-reader users hit 3 to 6 extra stops per slide and lose their place. | Mark off-screen slides `inert` (or `aria-hidden` plus `tabindex=-1` on their controls) and update when the active slide changes. | M | 2.4.3, 1.3.2 |
| A09 | P2 | A | Review/Flashcards, Writing, Speaking | Global `window` key handlers: `1` and `2` answer a flashcard, Enter/Space continue, Backspace removes a tile. They cannot be turned off or remapped. Enter/Space handlers `preventDefault` on `.card`, which is a div. | Single-character shortcuts can fire for speech-input users and are an A-level failure unless they can be disabled. | Only enable them while an exercise has focus, add a Settings toggle, or drop the digit shortcuts. | M | 2.1.4 |
| A10 | P2 | A | Many screens | Heading order skips: `h1` TC Trainer then `h3` ("Start here", "This week's focus", "Find your group", "You've been invited", "Personal bests") and `h5` "Weekly focus". Guided lessons and the Review screen have no `h1` at all (axe `page-has-heading-one`). Settings uses `h2 > fieldset legend` (legends are not headings, so there is no heading navigation inside Settings). | Heading navigation is the main way screen reader users scan a long page like Settings (9 sections) or Friends. | Use h2 for each card section, h3 below it; make each Settings section an `h3` (or add a visually hidden heading to each legend); give guided/review screens an `h1`. | S | 1.3.1, 2.4.6 |
| A11 | P2 | A | Study, Lesson list, Lesson page, Reviews | Small targets (measured at 390 px): tab bar buttons 114 x 41; lesson tick-boxes 35 x 51 (label box); "Save offline" chip 136 x 26; carousel dots 28 x 44; lesson-page word play buttons 40 x 40; Back button 34 x 43; End session "x" 33 x 43; "Play audio" 89 x 39; Settings link-buttons 20 to 28 high ("Change your weekly goal..." is 312 x 20, an axe target-size failure); "Not sure? Show the pronunciation" 225 x 28; new-words input 80 x 39. | WCAG 2.2 AA 2.5.8 needs 24 px (only the 20 px Settings link fails outright), but 44 px is the project's own stated standard and matters for older users with tremor. | Raise to >= 44 px (padding, not visual size): tab bar, offline chip, tick-box labels, dots (width), play buttons, "x" buttons, link-buttons. | M | 2.5.8 (AA), 2.5.5 (AAA) |
| A12 | P2 | A | Progress/legend, lesson list | The coloured progress bar (green mastered, blue learned, yellow learning) has a legend that is only colour swatches; segments are distinguished by colour and a thin outline. The bar's `aria-label` text is good for screen readers, and the `x/y` count helps. | Colour-blind users cannot tell blue from green reliably in a thin 6 px bar. | Add patterns or tiny labels in the legend, or put the three counts as text on the lesson page. | S | 1.4.1, 1.4.11 |
| A13 | P2 | A | Review (flashcard) | Counter `<span class="count" aria-label="cards remaining">10</span>` is a generic span with an `aria-label` (not announced reliably); it shows a bare number with no word. "End session" is an icon-only "x". | Unlabelled number is meaningless visually too. | Visible "10 left", real text instead of an aria-label on a span. | S | 1.3.1, 4.1.2 |
| A14 | P2 | A | Guided lesson, feedback sheet | After each answer focus moves to Continue and the polite live region (`.gl-sr`) announces only hearts. The verdict ("Not quite", the correct answer, "This one will come back later") is in an unannounced `role=group` that is read only when the user navigates to it. Speaking/Writing results rely on similar patterns. | A screen reader user hears "Continue, button" without knowing whether they were right or what the answer was. | Announce the verdict and correct answer through the live region, or move focus to the sheet title and let Continue be next. | S | 4.1.3 |
| A15 | P3 | A | Several | `label-content-name-mismatch`: buttons whose `aria-label` omits the visible text: "Leave group" (aria-label "Leave Class 3B"), "Hear 夜市: night market" word cards, Flashcard card. | Voice-control users saying "click Leave group" fail. | Start the label with the visible text ("Leave group, Class 3B"). | S | 2.5.3 |
| A16 | P3 | A | Move notice, "Saved offline" notice | The green "Saved. TC Trainer now works offline..." box is sticky at the top, is 212 px high at 320 px wide with 200% text (a quarter of a phone screen) and disappears after 5 s without a close button. The move notice stacks above the page header and pushes the app down by about 300 px on a phone. | At high zoom the status takes a third of the screen; a slow reader may not finish a 5 s notice. | Make these non-sticky or collapsible; keep the notice until dismissed; shorten copy. | S | 1.4.4, 2.2.1 |
| A17 | P3 | A | Global | Only `prefers-color-scheme` drives the theme; no in-app theme or text-size control; `forced-colors` handled in one stylesheet (`grammar.css`) only; `button:disabled` uses `opacity: .5`, giving about 2.6:1 on disabled primary buttons (exempt by WCAG, but hard to tell from "loading"). | Windows High Contrast and low-vision users get default browser rendering for most controls. | Test in forced-colors; add `@media (forced-colors: active)` rules for borders on buttons, tiles, progress bars and focus ring. | M | 1.4.11, 1.4.3 |
| A18 | P3 | A | Home, lesson page | Layout at 200% text size and 320 px: no horizontal page scroll anywhere (good). Content-clipping findings: the guided dialogue screen shows about three lines between the sticky toast and the sticky Continue button (`guided-a-FAIL-teach-dialogue-l320z2.png`); the Settings "Color syllables by tone" label touches the card edge (`settings-z2-320.png`); Progress "Words by level" table is wider than the screen (about 740 px at 390) and scrolls inside its box; the tab bar overflows the viewport by 5 to 6 px at 390 px / 200% (`Settings` right edge 395 vs 390). | Reflow mostly passes (1.4.10); the tab bar and the table are the edge cases. | Let the tab bar labels shrink or wrap; add a mobile table layout (stack rows) or a visible scroll cue on that table. | S | 1.4.10, 1.4.4 |
| A19 | P3 | A | Review screens | Chinese text carries `lang="zh-TW"` and pinyin carries `lang="zh-Latn-pinyin"` (checked on Study, lesson page, guided, Settings; zero CJK text nodes without a zh lang). | (Strength, listed for completeness.) | - | - | 3.1.2 |

### 3.2 Learner usability (L)

| ID | Sev | Persona | Screen | Evidence | Why it matters | Recommended fix | Eff | WCAG |
|---|---|---|---|---|---|---|---|---|
| L01 | P1 | L | First launch | The only welcome screen (`Landing`) is about accounts: email form, "I am 13 or older", "Send code", then a small secondary "Continue without an account". It appears only when accounts are enabled, the device is online and it is the first launch (and not at all when offline); there is no explanation of what the app is, what a lesson is, or what to tap first (`landing-l390.png`). | A new smartphone user meets an email form first; the skip button is visually lower priority than the form. Some users will believe they must give an email. | Make "Start learning" the primary button and "Sign in (optional)" secondary/collapsed. Add a 3-card intro ("Listen and tap", "Come back each day", "Your streak") or a first-lesson coach mark. Show it offline too. | M | 3.3.5 |
| L02 | P1 | L | Study (Home) | First screen after skipping: toast, streak flame with a bare "0", an XP ring "0", "This week 0 XP", "No goal set. About 500 XP would suit you.", "Seedling - Your first level is 100 XP: one guided lesson gets you there", then a card whose only action is Start (`home-l390.png`). XP, levels and goals are explained in game words before the learner has done anything. The carousel slide is as tall as its tallest slide, leaving a large empty block under "Start". | Cognitive load; the one useful thing (Start) is surrounded by numbers they do not understand yet. | Hide the XP/goal block until the first lesson is done (or collapse to a single line), shrink the strip to the height of the active slide. | M | 3.3.5 |
| L03 | P1 | L | Study | Five different routes into practice on one screen: carousel (Start/Continue/Practice), the goal slide's Speaking/Writing buttons, "Review due words", "Practice weak words", the Study list (Pinyin quiz, Meaning quiz, Speaking, Writing, Flashcards), plus Guided on each lesson row, plus lesson page practice buttons. Vocabulary overlaps: Study, Guided lesson, Review, Practice, Practice more, Exercises, Quiz, Flashcards, Weak words ("tricky card"). | A beginner cannot tell which is "the lesson", which is "revision" and which is "extra". The tab named Study contains a section named Study. | One primary path ("Today": continue lesson, then due review). Group the rest under "More practice". Rename the h2 and tab consistently (see glossary, section 6). | M | 3.3.5 |
| L04 | P2 | L | Study > Lessons | "Tick the lessons you want new words from. Tap a lesson to see its words." Every lesson row has a checkbox, a progress bar, a count and a Guided button, and checkboxes are 35 px wide. Lesson 1 is pre-ticked with a yellow bar and "0/21". The legend (mastered/learned/learning) appears only at the very end of a 2,600 px page. | Non-obvious concept ("active lessons" decide what the quizzes ask) with no explanation of what ticking changes. | Replace tick-boxes with a clear "Include in my practice" toggle per book/lesson, explain the effect in one sentence, put the legend next to the bar. | M | 3.3.2 |
| L05 | P2 | L | Lesson page | "~15 steps" and "With audio" render with no space between them ("~15 stepsWith audio"); "Mastery 0%" with a ring and no explanation; "Practice all 21 words" next to buttons named like quizzes; a back arrow button with only "<-" (`lesson-detail-l390.png`). | Cramped text and unexplained scores. | Separate the items; "Mastery" -> "How well you know it"; label the Back button. | S | 3.3.2 |
| L06 | P2 | L | Progress | "Mastery. Each word climbs six levels as you practice it on different days: New, Seen, Recognised, Recalled, Written, Mastered." Also "Lifetime XP", "Personal bests", "Best week" (`progress-l390.png`). | Jargon and a six-level scale that a casual learner does not need. | Show "Words learned" first; keep the six-level table behind "Details". | S | 3.1.5 |
| L07 | P2 | L | Settings | One 3,200 px page, nine sections: Pronunciation guide, Daily study (15 controls, mixing audio, hearts, XP, goal), Reminders, Voice, Tone checking, Offline books, Account, Your data. Terms: Zhuyin, "Color syllables by tone", "Hearts in guided lessons", "Let other apps' audio keep playing" with a 3-line iPhone note, "Check words by voice (iPhone asks for speech-recognition permission and may play a sound)". No section list or jump links. "Daily goal" is the fifteenth control in Daily study. | A learner changing the daily goal must scroll past 14 other toggles (or use the link from the Study card). Account (needed for a second device) is near the bottom. | Split into Settings home with 4 to 5 rows ("Daily goal", "Sound", "Account", "Backup", "Advanced") each opening a short screen, or add jump links; move Daily goal to the top. | M | 3.3.5, 2.4.5 |
| L08 | P2 | L | Account on a second device | Path: Settings tab, scroll to Account, email, tick "I am 13 or older", Send code, open mail, type 6-digit code, then a merge/start-fresh/erase decision: "This device already has progress from a different account. Choose what happens to it... merge-into-this-account / Start fresh on this device". Strengths: good labels, `autocomplete="one-time-code"`, numeric keypad, clear errors. Weakness: "merge into this account" and "Erase the study progress on this device?" are alarming for a new phone that has no data. | About 8 taps plus a mail app switch; the merge prompt should not appear when the device has no progress. | Skip the question when the device is empty; otherwise say "Keep what is on this phone" vs "Use what is saved in my account". | M | 3.3.2 |
| L09 | P2 | L | Backup / restore | Download a backup and "Restore from a backup" are at the very bottom, as a file picker styled as a button, next to a red "Reset progress" (same row). After picking a file the confirmation is off-screen (A02). | The most destructive action sits next to the most helpful one, and the restore dead-ends visibly. | Separate, add confirm text, scroll to it; label "Restore from a backup file". | S | 3.3.4 |
| L10 | P3 | L | Landing, Settings, notices | "TC" brand abbreviation is never explained; Pronunciation terms Pinyin and Zhuyin appear with no gloss ("ㄅㄆㄇ" is shown but not described); "Recognised/Recalled" British spelling mixed with "Color" and "practice". | Minor, but the app is aimed at learners worldwide. | One spelling convention; one-line gloss for Pinyin/Zhuyin. | S | 3.1.3 |
| L11 | P3 | L | Review | An exercise called "Speaking" shows a big "Show answer" primary button under a "Record" button; the first tap-target (Record) is secondary in weight. "Not sure? Show the pronunciation" is a small link. | The easiest path skips practice. | Make Record primary, keep Show answer as a quiet link. | S | - |
| L12 | P3 | L | Review done | A learner who unticks all lessons sees "All done / Nothing to practice right now. Tick a lesson on the home screen to choose words to practice." | Dead end if they do not know what "tick" refers to. | Add a button that jumps to the lesson list. | S | 3.3.3 |

### 3.3 Teacher/admin usability (T)

Tap counts (390 px phone, after sign-in, fake backend):

| Task | Taps | Notes |
|---|---|---|
| Create a group | Friends tab, type name, Create group = 3 (+ typing) | The "Create a group" card is below the larger Join card with nickname and emoji fields. |
| Share an invite | Share invite link (shown automatically after create); later: scroll, Admin tools > Share invite link = 2 to 3 | Good: native share sheet or Copy link; the code panel gets focus. |
| Set weekly focus | scroll past the board, tick "Show a weekly focus", Book picker, tick 1 to 5 lessons, This/Next week, Save focus = 6+ | See T03. |
| Rename a member | Show members, tap member, Rename, type, Save = 5 | Requires the "custom names" setting to be on; otherwise Rename is absent with no explanation. |
| Make another admin | Show members, tap member, Make admin = 3 (group admin). The separate global "Admins" section asks for an email address (owner only). | Two different "admin" concepts. |

| ID | Sev | Persona | Screen | Evidence | Why it matters | Recommended fix | Eff | WCAG |
|---|---|---|---|---|---|---|---|---|
| T01 | P1 | T | Friends tab visibility | The Friends tab appears only when the server flag is on and the user is signed in. A teacher who has not signed in sees only Study/Progress/Settings and no hint that groups exist; the Landing text says only "An optional friends leaderboard". | The teacher's first and most important task has no entry point until they find Account in Settings and sign in. | Add a "Groups and classes" row (and one line of explanation) on Study and Settings that leads to sign-in. | S | 3.3.5 |
| T02 | P2 | T | Friends (admin first visit) | The first card for an admin is "Join with a code" (code, nickname, emoji chooser, "New suggestion", privacy note, Join), and "Create a group" is the next card below the fold; "Admin tools" says "No groups yet." (`friends-first-admin-full.png`). | The role with the most important job sees a learner's form first. | When the user can create groups, lead with two equal choices: "I'm a teacher: create a group" / "I have a code". | S | 3.3.5 |
| T03 | P2 | T | Admin tools, Weekly focus | Admin tools sit below the 10-row board. The focus editor combines a checkbox ("Show a weekly focus to this group"), a "Chapters (1 of 5)" chip list, a Book dropdown, ten lesson checkboxes, a This week/Next week switch and a disabled Save focus. "Chapters" is used for what everywhere else is "Lesson" (`friends-admin-tools-l390.png`, `friends-focus-l390.png`). | Seven controls on one scroll; the word "chapter" breaks the app's own vocabulary; "focus" is not a word learners know. | Use "Lesson" everywhere; rename to "This week's lessons for the group"; show the changes in a preview line ("Members will see: Book 2 Lesson 3"); put Admin tools behind a visible "Manage group" button at the top of the board. | M | 3.3.5 |
| T04 | P2 | T | Members | "Rotate code" is jargon; the consequence ("turns the old link off") appears only in the code panel text. "Share invite link", "Show members", "Rotate code" are three equal secondary buttons. | An admin may click Rotate code by mistake and lock out a class that has not joined yet. | Rename "Make a new code (old link stops working)", confirm. | S | 3.3.4 |
| T05 | P2 | T | Friends header | A button labelled "Settings" inside Friends (`friends-board-admin-l390.png`) opens "Friends settings" (nickname, groups, delete data), while the tab bar also has "Settings". | Two "Settings" in one screen; a teacher looking for "rename" or "leave" goes to the wrong one. | Rename to "My name and groups". | S | 2.4.6 |
| T06 | P2 | T | Report a nickname | A teacher sees a flag button per row; the reported state is visible to admins only inside the member list (not checked against the real server). | Moderation is hidden, small (44 px but icon-only, label is visible only to AT). | Show a count ("1 reported") on the board for admins, add a visible text label. | S | 1.1.1 |
| T07 | P3 | T | Create group | The group name hint "Up to 30 letters, numbers or spaces" differs from the input `maxLength=60` (code); the code is "shown once" and later retrievable only through Admin tools. | Minor inconsistency; trust. | Align. | S | 3.3.2 |
| T08 | P3 | T | Invite link landing | Invited learners get a deliberately generic notice before sign-in (good for privacy) but "Sign in or make a free account below, then you can join with one tap" has no group name; after joining the nickname form still shows "New suggestion". | Fine for privacy; fine for non-tech users. | Keep; consider showing the group name after sign-in only. | - | - |

### 3.4 Navigation, structure and help (IA)

| ID | Sev | Persona | Screen | Evidence | Why it matters | Recommended fix | Eff | WCAG |
|---|---|---|---|---|---|---|---|---|
| N01 | P1 | L, A | Whole app | There is no Help, About, "How it works" or FAQ anywhere in the app (grep of all components: only form helper text). First-run onboarding is only the account landing. | The target users (older adults, new smartphone users, teachers) have no place to learn what the app does, what XP/streak/hearts mean, or how to back up. | Add a Help entry (Settings top and a "?" on Study) with 6 to 8 short answers: first lesson, daily goal, review, offline, second device, backup, groups. | M | 3.3.5 |
| N02 | P2 | L | Tab bar | Text-only tabs "Study / Progress / Friends / Settings" (good, readable, 4 max). But Friends appears and disappears with account state, and Study stays "active" for the lesson page, review and guided lessons. | Predictable; tab count changes. | Consistent `aria-current`, keep Friends visible with an explanatory sign-in state. | S | 3.2.3 |
| N03 | P2 | L | Study | The streak chip (flame + "0") has no visible words; a user asks "0 what?". aria-label is good ("No streak yet"). | Icon without text. | "0-day streak" on first view. | S | 1.1.1 (visual) |
| N04 | P2 | L | Study > Settings | "Change goal" and "Set a goal" jump to Settings with the goal picker in view (nice), but there are two different goals: "daily goal" (answers a day, in Settings) and "weekly goal" (XP, set on the Progress screen), explained by a Settings link. | Two goals in two places with similar words. | One "Goals" screen with both. | M | 3.3.2 |
| N05 | P3 | A | Guided lesson | Escape opens "Leave this lesson?"; the "x" is the only exit and is labelled "Leave lesson" (good). Moving to a new step focuses the step heading (good). | (Strength, listed for completeness.) | - | - | 2.4.3 |
| N06 | P3 | L | Offline | When the lesson index is not cached the guided card is simply missing; the Start slide says "Needs a connection unless the book is saved offline" only on that slide. | Silent failure. | Visible "Offline: saved books only" state on Study. | S | 3.3.1 |

## 4. Quick wins (each S, mostly CSS/attribute changes)

1. A01 - remove `role="button"`/`aria-label` from the flashcard `.card`; make the revealed answer readable.
2. A02 - scroll and focus the restore/reset confirmation when it opens.
3. A03 - dark-mode primary button colour (3.63:1 to at least 4.5:1) in the CSS variable only.
4. A04/A05 - darken link blue, tone-2 and `--hard` by one step.
5. A06 - move "Save offline" out of `<summary>`.
6. A07 - `aria-label` on the tab `<nav>` and `aria-current` on all tabs.
7. A10 - fix heading levels (h3 under h1 becomes h2); add `h1` to guided/review screens.
8. A11 - raise tab bar, tick-box, chip, dot, play and "x" targets to 44 px via padding.
9. A14 - announce the verdict and answer in the existing live region.
10. L05 - add the missing space in "~15 steps With audio", rename "Mastery 0%" to plain words.
11. T05 - rename Friends' "Settings" button; T03 - replace "chapter" by "lesson".
12. L01 - make "Continue without an account" the primary button on the welcome screen.

## 5. Larger redesign suggestions

1. **First-run onboarding.** Three screens or a coach mark ("Tap Start", "Listen and tap", "Come back tomorrow"), shown offline too, with accounts as an optional later step. Hide XP/goals until the first lesson is finished.
2. **One "Today" path on Study.** Continue lesson, Due words, then a collapsed "More practice" list. Reduce five routes to two. Keep Exercises under a labelled "Drills" group.
3. **Settings restructure.** A short Settings home: Daily goal, Sound, Reading style (Pinyin/Zhuyin), Account and sync, Backup, Advanced (tone checking, offline books, hearts, reminders). Each opens its own screen; Account gets a "Use on another device" guided card (email, code, done).
4. **Help and glossary.** A "How this app works" page plus in-context "What's this?" for XP, mastery and streak. Include a one-page teacher guide (create group, share link, weekly lessons, rename, reports).
5. **Teacher "Manage group" screen.** Move Admin tools to a separate screen from the board: Invite, Members (with rename/promote/remove), Weekly lessons, Codes. The board becomes read-only for everyone.
6. **Account-state-aware Friends tab.** Always show Friends (or "Groups"); when signed out it explains and offers sign-in.
7. **Accessibility baseline.** Add axe-core to the e2e suite as a dev-only check on 6 key screens (it can stay in `e2e/`, not the app), a forced-colors pass, and a text-size setting in the app for devices that ignore system text scale.
8. **Audio-first mode for low vision.** The guided lesson already has strong audio; add a "read this out" toggle and larger text size options.

## 6. Proposed terminology glossary

| Today | Use | Note |
|---|---|---|
| Study (tab) and Study (h2) | Tab: "Learn"; section: "Practice" | Remove the duplicate. |
| Guided lesson / Guided / Start guided lesson | "Lesson" | The step-by-step lesson is the lesson. |
| Review due words / Practice weak words / Practice more / Pinyin quiz / Meaning quiz / Flashcards | "Daily review" (due words), "Trouble words" (weak), "Practice" (quizzes) | Single verb for each. |
| Chapter / lesson | "Lesson" only | Leaderboard focus uses "chapter". |
| Mastery, mastered, Seedling | "How well you know it" / "Known" / level names with an explanation | |
| Focus / Weekly focus | "This week's lessons" (group) | |
| Rotate code | "New code (old link stops working)" | |
| Steady learners | "Most days practised" | |
| Zhuyin | "Zhuyin (Bopomofo)" with a one-line gloss | |
| Hearts | Keep, but explain once in Help | |

## 7. Things done well

- Focus ring is a 3 px accent outline on every control; every tab stop checked had one.
- Native `<dialog>` for Leave lesson: modal, Escape closes, focus goes to "Keep going", focus returns to the "x" button.
- Landing screen moves focus to its `h1`; focus goes to `main` when it is dismissed; skip button is not buried.
- Sign-in form: associated labels, `autocomplete`, numeric keypad, `aria-describedby`, `role="alert"` errors, resend countdown announced politely.
- Friends board: real `<table>` with caption and row headers, "(You)" in text plus `aria-current`, ties share ranks, report buttons labelled per nickname, avatar picker is a proper radiogroup with names, live notice region.
- Word-order tiles show a symbol and a legend with the colour (right place, wrong place, not in sentence); right/wrong feedback carries a symbol; Know/Not yet have a check and a cross.
- Chinese text is marked `lang="zh-TW"` and pinyin `lang="zh-Latn-pinyin"` everywhere I scanned.
- Reduced-motion is honoured in confetti, count-up, sheet slide, carousel and spinner; the celebration is a labelled modal that traps Tab and closes with Escape.
- Reflows at 320 px and 200% text with no horizontal page scroll; rem-based type; viewport does not block zoom.
- The carousel has arrow buttons, dots, arrow-key support and a roledescription.
- Copy on privacy ("Members will see your nickname, emoji and weekly XP and rank. Your email is never shown.") is plain and honest.

## 8. Proposed fix plan (batches for implementation agents)

**Batch 1 - Accessibility blockers (one agent, S each, about one day).** A01, A02, A14, A07, A06. Add unit/e2e assertions: AX tree contains the answer text after reveal; restore dialog receives focus; tab bar has an accessible name and `aria-current`.
Files: `app/src/components/exercises/Flashcard.tsx`, `common.tsx`, `SettingsView.tsx`, `lesson/StepFrame.tsx`, `App.tsx`, `Home.tsx`/`OfflineBooks.tsx`, `index.css`.

**Batch 2 - Colour and contrast (S).** A03, A04, A05, A12, A17 (forced-colors for buttons, tiles, bars). Only CSS custom properties and a few overrides in `index.css`, `xp.css`, `lesson.css`. Re-run axe in light, dark and 200% text size.

**Batch 3 - Touch targets, zoom and structure (S to M).** A08, A09, A10, A11, A13, A15, A16, A18. Inert off-screen carousel slides, heading levels, 44 px targets, remove the sticky toast or make it dismissible, make the Progress table responsive, shorten the key shortcuts or make them optional.

**Batch 4 - Copy and terminology (S, needs the owner to approve wording).** L05, L06, L10, N03, T03, T04, T05, glossary section 6. No logic changes; update e2e text assertions at the same time.

**Batch 5 - First-run and Study simplification (M, needs owner decision).** L01, L02, L03, L04, L12. New welcome flow, a hidden XP block before the first lesson, one primary "Today" path. Update the landing and home e2e suites.

**Batch 6 - Settings and Account restructure (M).** L07, L08, L09, N04. New Settings home with sub-screens, Daily goal at the top, a guided "Use on another device" card, smarter merge prompt.

**Batch 7 - Teacher flows (M).** T01, T02, T03, T06, T07; optionally a dedicated "Manage group" screen (redesign 5).

**Batch 8 - Help and docs (M, owner content).** N01, redesign 4. A Help screen and a short teacher guide. Content for any wording about lessons is AI-written and unreviewed, so flag it for proofreading as per CLAUDE.md.

**Batch 9 - Guardrail (S).** Add a dev-only axe-core check to `e2e/` for Study, a guided step, Review, Settings, Friends board and landing (keep it in `e2e/package.json` only if the owner agrees to a dev dependency there, otherwise run it ad hoc).

## 9. Appendix: raw numbers

- Axe violations (serious/moderate only, de-duplicated by rule across 6 configurations): color-contrast (serious), nested-interactive (serious, Study lesson list and flashcard), label-content-name-mismatch (serious, Friends settings, guided vocab cards, flashcard), target-size (serious, Settings), heading-order (moderate, most screens), page-has-heading-one (moderate, guided lessons). No critical violations. No `aria-valid-attr`, `label`, `image-alt`, `landmark` or `lang` violations.
- Contrast (my calculations): muted text `#6b665d` on `#f6f4ef` 5.19, on `#efece4` 4.83; accent `#b3261e` on `#efece4` 5.54; white on accent 6.54; dark muted on dark bg 6.71; dark accent text on dark surface 4.46 (small text, borderline); white on dark accent button 3.64; progress segment against track: mastered 5.66, learned 3.74, learning 1.38 (needs the outline it has).
- Page height: Study about 2,650 px, Settings about 3,200 px (390 px wide).
- Tab walk on Study at 390 px: 22 stops to reach the second lesson row, including the offline-chip button inside the Book 1 summary and 3 stops on the off-screen goal slide.
