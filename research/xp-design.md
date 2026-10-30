# XP design for TCTrainer (codebase side)

Written by a design agent on 2026-10-29 from the code as of commit 85b6591. Companion to `xp-gamification.md` (outside research). Nothing here is built yet.

## 0. Current state (verified in code)

- XP is earned only in guided lessons (`lib/lesson/xp.ts`): 10 per first-try answer, 15 per speak-line, 4 per retry, +20 completion, +10 flawless. Both bonuses are removed when hearts are off. A same-day repeat halves the XP.
- Stored as `DayRecord.xp?` (per day, written by `recordLessonAnswer` in `progress.ts`) and `LessonProgress.xpTotal` (per lesson).
- Flashcard/review answers earn no XP. XP is shown only in `lesson/Summary.tsx` and affects nothing. Dexie is v3; `BACKUP_FORMAT` is 3.
- Streak and daily goal never read XP. The worker only knows the reminder time and must not learn XP.
- A typical 15-minute day is one guided run (~150-200 XP) or 20-40 review answers (0 XP today). Pacing below assumes ~150 XP/day.

## 1. Cross-cutting rules (all options)

**Source of truth.** Lifetime XP = sum of `days.xp` (not `lessons.xpTotal`, which would double count). Never store a level; derive it from lifetime XP so curve changes and restores can't drift.

**XP should reflect learning.** A pure module `lib/xp/award.ts` decides every amount:
- Guided lessons keep current rates, plus +5 for each word first introduced in the run.
- Due reviews (card not New): 3 XP for Good/Easy, 1 for Hard, 0 for Again.
- Reviewing a card with interval > 7 days (a retained word): 5 XP. Rewards remembering after a gap.
- Cards that are not due earn nothing (no extra-practice farming).

**Anti-farming.** Repeat taper per lesson: 2nd run same day 50%, 3rd 25%, then 0. Same card earns XP once per day. Above 400 XP in a local day the rate drops to 25%, shown honestly ("bonus XP is paused for today; extra practice still helps you"). Nothing is lost.

**Streak and daily goal.** XP never gates, extends or repairs a streak; no spending XP on freezes (that would create a loss-aversion economy). XP never changes `dayCounts`/`DAY_RULE`. One light coupling: completing the daily goal grants +10 XP once per day.

## 2. Level curve

Cumulative XP to reach level n: `T(n) = round(100 * n^1.5, nearest 5)`.

| Level | Cumulative XP | Days at ~150 XP/day |
|---|---|---|
| 1 | 100 | 1 |
| 2 | 285 | 2 |
| 3 | 520 | 3-4 |
| 5 | 1,120 | 7-8 |
| 8 | 2,260 | 15 |
| 10 | 3,160 | 3 weeks |
| 15 | 5,810 | 5-6 weeks |
| 20 | 8,945 | 2 months |
| 30 | 16,430 | 3.7 months |
| 40 | 25,300 | 5.6 months |
| 50 | 35,355 | 8 months |

Early levels every 1-2 days, later ones every 1-2 weeks; a half-pace student still sees a milestone weekly. Display capped at level 60, then a total-XP counter. Named tiers (rank titles, not gates; placeholder names for the content owner): L1 Seedling, L8 Sprout, L16 Bamboo, L26 Pine, L40 Plum blossom. Pure module `lib/xp/levels.ts`: `levelFor(xp) -> {level, tier, into, span, toNext}`, `xpForLevel(n)`.

**Migration/backfill (Dexie v4).** Existing users have little XP (only lessons earned it). One-time upgrade: for each day without `xpBackfill`, add an estimate from its stored `reviews` at the new review rates, set `day.xpBackfill = true`, never overwrite existing `xp`. Deterministic and idempotent; explain as "we counted your earlier reviews". Test with an empty and a large DB.

## 3. Option A: levels, ranks, XP bar, history

- Data: Dexie v4, `days` gains optional `xpBy?: {lesson, review, learn, goal}` and `xpBackfill?`. `BACKUP_FORMAT` 4 as a marker; `parseBackup` accepts 1-4.
- UI: compact `XpBar` under the daily goal ("Level 7, Sprout, 12/150 XP to level 8"); Summary count-up + bar fill, "Level up" only if crossed, breakdown with new rows for new/remembered words; small dismissible level-up card in Celebration; `ProgressView` with level, tier, lifetime XP and an 8-week plain-SVG bar chart with a table fallback.
- Sound/motion: add `'level-up'` and `'xp'` to `lib/sfx.ts`; `prefers-reduced-motion` snaps values, no confetti.
- Accessibility: `role="progressbar"` with aria-valuenow and text label; aria-live polite for level-up; colour never the only signal.
- Files: new `lib/xp/{levels,award,ledger}.ts`, `components/{XpBar,ProgressView,XpChart}.tsx` + tests; edit `db.ts`, `progress.ts`, `backup.ts`, `lesson/complete.ts`, `Review.tsx`, `Home.tsx`, `Summary.tsx`, `Celebration.tsx`, `sfx.ts`.
- Parallel split: (1) pure `xp/*` + tests; (2) db/backup migration; (3) UI; (4) wiring awards into Review/complete after (1).
- Risk: low. Retroactive XP may feel arbitrary (hence the backfill line); write XP inside the existing answer transaction so answering doesn't slow.

## 4. Option B: A + self-referenced weekly goal and "league" against your past

- Setting `weeklyXpGoal: number | null`; week starts local Monday; everything else derived from `days` (no new table).
- Weekly goal: first suggestion = median of last 4 non-empty weeks, rounded to 50, minimum 300; presets Gentle 500 / Steady 900 / Keen 1,400; never raised automatically. A missed week shows nothing negative; the card just restarts Monday.
- Past-self comparison, no fake humans, no ranking, no demotion: this week vs the average of your last 4 weeks, vs your best week; neutral labels "Warming up / On pace / Beating your average"; a two-line SVG chart; a Sunday recap in `ProgressView`.
- Optional deterministic challenges (no randomness): "Beat your best day", "Learn 10 new words this week", "Review 5 words kept 30+ days"; modest +25 XP.
- Notifications: server never knows XP. The on-device weekly digest may add "This week you earned N XP". No streak-threat copy.
- Files: new `lib/xp/{weekly,challenges}.ts`, `components/{WeeklyCard,WeekCompare}.tsx`; edit `settings.ts`, `SettingsView.tsx`, `Home.tsx`, `ProgressView.tsx`, `digest.ts`.
- Risk: medium (weekly goals can nag): card collapses once met; "hide weekly goal" setting.

## 5. Option C: B + collection progression

- Dexie v5 adds `marks: 'id, kind, earnedAt'` (seals, regions, plants); backup gains an optional `marks` array. Marks are derived and idempotent, so nothing is irreplaceable.
- Mastery map per book: a grid of lesson regions whose fill is the fraction of that lesson's words with a retained card (stability/interval threshold), not raw XP; XP only adds sparkle. Patterns as well as colour; no decay once reached.
- Seals for milestones (each tier, each book finished, 100 words retained, 30 study days, first perfect lesson, first word kept 90 days). Optional character "garden" that grows with writing-card maturity, no wilting.
- Highest risk (art/copy scope, new table, restore compatibility; garden can feel like a Tamagotchi). Build only map and seals first.

## 6. What could feel manipulative, and how this avoids it

- Loss aversion: XP, levels and marks never decay, expire or get spent; weekly goal resets silently; no leaderboard drop.
- Streak coupling: XP can't buy/repair a streak; the streak doesn't multiply XP.
- Fake urgency: no timers, "double XP weekends" or limited-time events.
- Variable rewards: fixed, pre-announced amounts; no mystery boxes.
- Notifications: only the existing reminder; nothing XP-based from the server; no guilt copy.
- Shaming: comparisons only to your own past with neutral labels; no red states.
- Over-justification: learning-weighted awards and the daily taper push toward real work; a "Show XP and levels" setting hides all XP UI.
- Honest caveat: levels are inherently a score; mitigations are retention-weighted awards and a mastery map that doesn't care about XP.

## 7. Recommendation

Build A now, then the weekly-goal half of B; spike only the mastery map from C. Order: (1) `xp/levels.ts` + `xp/award.ts` with tests and the v4 migration/backfill; (2) wire awards into reviews and lessons; (3) XpBar, Summary count-up, level-up card, sfx; (4) ProgressView with 8-week history; (5) weekly goal + past-self comparison; (6) mastery map spike.
