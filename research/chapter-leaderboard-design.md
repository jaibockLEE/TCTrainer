# Per-chapter ("Focus") leaderboard (design)

Written before coding, against the code on branch `worktree-agent-ac1f5ea0ec69fce80` (after commit c8bba4b). Builds on `accounts-leaderboard-design.md`; all principles there still hold (local-first, monotone merges, plausibility clamps, nickname-only display).

A "chapter" is a textbook lesson. Its id in the app is `lessonKey(book, lesson)`, e.g. `2-3` (Book 2 Lesson 3), the same id as `lessons.lessonId` and `app/public/lessons/index.json`. Word ids are `b2-3-7`, so a word's lesson is `2-3` by pattern. (The owner's brief wrote `b2-3`; the existing id has no `b`, and I kept it.)

## a. What data exists per lesson today

| Source | Knows its lesson? | Today |
|---|---|---|
| Guided-lesson answer, completion bonus, writing XP | Yes (`GuidedLesson` has `id`, `LessonResult.lessonId`) | Credited to the day as `xpBy.lesson`, lesson id dropped |
| New-word XP (`learn`) | Yes, from the word id | Credited to the day, id dropped |
| Review XP (`rate()` with `award`) | Yes, from `card.wordId` (`b1-3-23` -> `1-3`; repeats already point at the original word) | Credited to the day, id dropped |
| Sentence-speaking XP (`Review.tsx`) | No (not tied to a lesson) | Counts for the week, never for a chapter |
| Goal cheer | No | Never attributed to a chapter |
| `lessons.xpTotal` | Lifetime per lesson | No dates; cannot give a week. Not used |

So the per-lesson split exists at the moment of crediting but is thrown away. The synced `days` pages carry only per-day totals and per-source totals (`xpBy`), so the server cannot learn "XP in lesson 2-3 this week" today. Reviews pages do carry `cardId` (so word, so lesson) with timestamps, but not the XP each review paid (that depends on state the server does not have), so deriving from reviews would be a guess. Rejected.

## b. How the server learns per-chapter weekly XP

Add one optional field to the day record: **`xpByLesson: Record<lessonId, number>`**, the XP actually credited that day (after the quiet cap) to each lesson. It lives inside the existing `days` page, so:

- **No new page kind, no schema bump, backup format stays 5.** `createBackup` copies day rows whole and `parseBackup` keeps them, so the field round-trips; an old backup simply lacks it. Existing dirty-marking already marks the `days` page whenever a day row changes, and the write that adds XP is the same write that adds `xpByLesson`, so no new hook is needed in `sync/dirty.ts`.
- **Merge:** per-key max (`maxMaps`), the same rule as `xpBy`. Max is commutative, associative and idempotent, so a device syncing twice, or two devices in any order, cannot double count. `xpByLesson` is added to the known keys of `mergeDay` (otherwise the generic "extras" rule would keep one whole object and lose keys).
- **Validation (push):** at most 40 keys, keys must look like a lesson id (`^[1-9]\d?-[1-9]\d?$`), values integers in `[0, MAX_COUNT]`.
- **Plausibility (server side, `clampDayLessonXp` in `shared/plausibility.ts`):** values are cleaned (valid ids only, integers >= 0), each is capped at `maxPlausibleDayXp`, and the sum over a day is capped at that day's own (already clamped) XP total by scaling down proportionally and rounding down. So focus XP can never exceed the learner's weekly XP, and the weekly total is already cross-checked against reviews. Weeks the existing checks flag stay off the board for others, exactly like the main board. A hand-crafted push can still claim any split of up to the plausible daily maximum; that is the same trust level as the weekly board.
- **Storage:** new table `user_lesson_weeks(user_id, week, lesson_id, xp, updated)`, primary key `(user_id, week, lesson_id)`: **per user, per week, per lesson, stored once.** The after-push hook (`recomputeWeeklyScores`, same pass, same already-loaded `days` pages, same three writable weeks) recomputes the rows, upserts those that changed and deletes ones that vanished, in one batch; an unchanged push writes nothing. Extra cost on a push: one SELECT on the primary key prefix, plus a batch only when something changed. Ranking is computed at read time: one query per board read joins members with `SUM(xp) ... WHERE lesson_id IN (focus set)`.
- **Backfill, honestly:** nothing before this version has a lesson split, and it cannot be reconstructed truthfully (see a). Focus XP counts **only from the first day a learner's device runs the new version**. Within a day that straddles the upgrade, only the part credited after the upgrade is attributed (the attributed sum is always <= the day's XP). Learners on an older app version still sync fine (the unknown field is preserved) but contribute no focus XP until they update. The Friends copy does not promise otherwise.

## c. Admin controls

Table `group_focus(group_id, week, enabled, lessons, updated)`, one row per change, keyed by the Monday it **applies from**. `lessons` is a JSON array of 1 to 5 lesson ids (sorted, de-duplicated, pattern-checked). The effective focus for any week W is the row with the greatest `week <= W`; none, or `enabled = 0`, means no focus for that week. So:

- "Every week until changed" is the default behaviour (a row stays in force until another replaces it).
- The admin chooses **"from this week"** (writes/replaces the current Monday's row; takes effect immediately, including for XP already earned this week) or **"from next week"** (writes the next Monday's row; this week is untouched). No other dates are accepted.
- Past weeks keep the focus set that was in force, so last week's board stays correct after an edit. Superseded rows older than 12 weeks are pruned on each save.
- Only a caller who passes `mayManage` (admin who owns the group or an orphaned group, or super) can `PUT`; plain members get 403. Members can `GET` (the current and, for managers, the upcoming setting).
- A group with no row, or with the latest row disabled, behaves exactly as before: no card, no toggle.

API: `GET /api/board/groups/:id/focus`, `PUT /api/board/groups/:id/focus` `{enabled, lessons, from: 'now'|'next'}`; `GET /api/board?view=focus`; `/api/board/me` adds `groups[].focus: {enabled, lessons}` (current week) so the client needs no extra call to know whether to show the card.

## d. Learner view

Friends tab, groups with focus on only:

- A **"This week's focus"** card above the controls: each chapter as "Book 2 · Lesson 3" with its English title, and a **"Practise this chapter"** button (44px) that opens that guided lesson through the same `onGuided(book, lesson)` the Study tab uses (the Leaderboard component gets the callback as a prop).
- A third segment, **"Focus"**, in the "What to rank by" control. It ranks this week's XP earned in the focus chapters only, with the same rules as the main board: nickname + emoji only, not-listed when hidden, "Hide my rank" shows only your own number, flagged others not listed, ties share a rank and are tie-broken by the stable user id, top 10 + neighbours. The table drops the Days column. The last-week selector works (it uses the focus set in force that week).
- Copy is calm: "This week you have earned N XP in the focus chapters." and, at zero, "Practise a focus chapter and your focus XP starts here." No streak, loss or countdown wording. Reviews of words from a focus chapter count too, and the card says so in one line.

Admins (in the existing per-group Admin tools, both on the Friends tab and in Friends settings): **"Weekly focus"** with an "Show a weekly focus to this group" checkbox, a Book picker with that book's lessons as checkboxes (titles from the lessons index; a chip list of the chosen chapters with remove buttons; max 5, calm message at the limit), a "From this week / From next week" choice and **Save focus**. Save confirms in the status line: "Focus saved. Learners will see it ...". Nothing is sent until Save.

## e. Privacy

Only nickname, emoji, aggregate focus XP and the rank are returned, never emails or ids (rows keep the existing opaque per-group `key`). Learners who hid their rank stay hidden; opted-out learners are not listed. Ranking joins `memberships`, so leaving or being removed from a group drops you from its focus board immediately. Account deletion, "delete my leaderboard data", and the 8-week score pruning also remove / prune `user_lesson_weeks`; group deletion removes `group_focus`. Per-lesson XP stays inside the same account as the rest of the progress data and is never shown per person except as the focus total.

## Limits to remember

- History before this version does not count; only newly-updated devices contribute.
- Review XP for a word counts for the word's *home* lesson (a repeated word counts for the lesson that first taught it).
- Weekly boundaries are the learner's local calendar dates keyed by Monday (same as the main board), so a late-night session lands in the learner's own local week.
