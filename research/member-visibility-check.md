# Are all group members visible on the Friends board? (check and findings)

Written for the owner. Everything here is read-only and prints counts and group names only: no emails, no nicknames,
no user ids. Run each query yourself against production (nothing in the repo or in CI ever touches the remote database):

```
npx wrangler d1 execute tctrainer --remote --command "<one query>"
```

(Put the query on one line, inside double quotes, as shown. Add `--json` if you want machine-readable output.)

## What the code does today (after the fix)

**Every member of a group appears on that group's board, for every other member, always.** (Update: the plausibility flag
`weekly_scores.flagged = 1`, which used to hide a member from the others, is now only a note for admins: "Score under review" in
the Members list and in Super admin tools. It is still computed on every sync. A flagged score is ranked as stored; the daily and
weekly XP clamps in `shared/plausibility.ts` still bound it. The owner's own account is never marked.) So nothing hides anyone:

| Situation | Listed? | How it shows |
|---|---|---|
| No `profiles` row (profiles are created lazily on the first `/api/board/me` or join) | yes | generated nickname and avatar |
| No `weekly_scores` row for the week (never synced, or 0 XP: a row is only written once there is XP or an active day) | yes | 0 XP, 0 days |
| Legacy `profiles.opted_in = 0` / `hide_rank = 1` | yes | those columns are ignored |
| Identical nicknames | yes | "Name", "Name 2", ... |
| `weekly_scores.flagged = 1` for that week | yes (since this change) | ranked with the stored score; admins see "Score under review" in the Members list and Super admin tools |
| Steady / Focus views | yes | 0 days / 0 focus XP |

### Why members used to look "missing" (root causes found)

1. **The board only sent the top 10 plus the viewer's row and one neighbour each side** (`TOP_N = 10` in
   `worker/routes/board.ts`, with `segmentRows` in the app drawing "and the learners next to you"). In a group of 15
   or more, the middle and bottom of the table was simply never sent, and there was no "show everyone" control: only
   admins could list members, on another screen. **This is the main cause and is fixed**: the Worker now returns every
   listed member (a group holds at most `MEMBER_CAP = 60`, so the response stays small).
2. **Flagged members used to be hidden from others** (this is why the owner saw people such as "Noble Owl" and "Bright Panda"
   missing). That rule is removed: they are listed. The header count differed from the rows meanwhile. The
   board reports `memberCount` (all members) and `shownCount` (rows others can see), and the Friends screen shows the
   number of rows it lists. Admins still see everyone on the Members page.
3. The Focus view with no focus in force answered `memberCount: 0`; it now reports the real count (rows stay empty by design).
4. Not causes (checked, each has a test): members without a profile or without a score row (the queries are LEFT JOINs),
   legacy `opted_in` / `hide_rank`, missing nickname, tied ranks, the member cap, week selection. No row limit or
   pagination exists elsewhere. No D1 migration is needed.

## The production check

Run A first. For every group it compares what the database holds with what the board will list this week.

### A. Memberships vs listed members, per group (the main check)

```
SELECT g.name, (SELECT COUNT(*) FROM memberships m WHERE m.group_id = g.id) AS members, (SELECT COUNT(*) FROM memberships m JOIN profiles p ON p.user_id = m.user_id WHERE m.group_id = g.id) AS with_profile, (SELECT COUNT(*) FROM memberships m JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = date('now','-6 days','weekday 1') WHERE m.group_id = g.id) AS with_score_this_week, (SELECT COUNT(*) FROM memberships m JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = date('now','-6 days','weekday 1') WHERE m.group_id = g.id AND s.flagged = 1) AS under_review, (SELECT COUNT(*) FROM memberships m WHERE m.group_id = g.id) - (SELECT COUNT(*) FROM memberships m JOIN weekly_scores s ON s.user_id = m.user_id AND s.week = date('now','-6 days','weekday 1') WHERE m.group_id = g.id AND s.flagged = 1) AS expected_listed FROM groups g ORDER BY members DESC
```

How to read a row:

- `expected_listed` is the number of rows the board shows to others now (and `members` is what the header and the admin
  Members page count). They are now equal for every group; `under_review` is only how many of them carry the admin note.
- `with_profile < members`: some members have no profile row yet. They are still listed (generated name). Harmless.
- `with_score_this_week < members`: some have no score row this week. Still listed with 0 XP. Harmless.
- If the Friends board of a group shows fewer rows than `expected_listed`, the deployed Worker is still the old one
  (top 10 only) or the app is showing a stale cached board (Refresh). After deploying this change they must match.

### B. Memberships that point at nothing (should be 0)

```
SELECT (SELECT COUNT(*) FROM memberships m LEFT JOIN users u ON u.id = m.user_id WHERE u.id IS NULL) AS members_without_user, (SELECT COUNT(*) FROM memberships m LEFT JOIN groups g ON g.id = m.group_id WHERE g.id IS NULL) AS members_without_group, (SELECT COUNT(*) FROM groups g WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.group_id = g.id)) AS empty_groups, (SELECT COUNT(*) FROM groups g WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.group_id = g.id AND m.role IN ('owner','admin'))) AS groups_without_admin
```

- `members_without_user` / `members_without_group` above 0: orphan rows (they count in `members` but can never show a
  person). Foreign keys normally prevent this; tell me if it is not 0.
- `empty_groups` above 0: groups nobody is in (they are deleted when the last member leaves, so normally 0).
- `groups_without_admin` above 0: only the super admin can manage that group.

### C. How many members each group has against the cap (60) and per person (5 groups)

```
SELECT (SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM memberships GROUP BY group_id)) AS biggest_group, (SELECT COUNT(*) FROM (SELECT group_id FROM memberships GROUP BY group_id HAVING COUNT(*) >= 60)) AS groups_at_cap, (SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM memberships GROUP BY user_id)) AS most_groups_for_one_person
```

- `groups_at_cap` above 0: new people are told "This group is full". That is a real reason someone "cannot appear".

### D. Scores under review (information only: these members ARE listed)

```
SELECT s.week, COUNT(*) AS flagged_scores, COUNT(DISTINCT s.user_id) AS people FROM weekly_scores s WHERE s.flagged = 1 GROUP BY s.week ORDER BY s.week DESC LIMIT 8
```

- A large number for the current week means the plausibility checks are hiding many people; look at that before
  anything else. (In Super admin tools each user's group row says "On the board. This week's score is under review.")

### E. Legacy profile columns and missing profiles among people in groups

```
SELECT (SELECT COUNT(*) FROM profiles p WHERE p.opted_in = 0 AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = p.user_id)) AS legacy_opted_out_in_groups, (SELECT COUNT(*) FROM profiles p WHERE p.hide_rank = 1 AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = p.user_id)) AS legacy_hide_rank_in_groups, (SELECT COUNT(DISTINCT m.user_id) FROM memberships m WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = m.user_id)) AS members_without_profile
```

- The two legacy counts can be anything: those columns are ignored and these people are listed. The numbers explain why
  an old build of the app might once have hidden them.
- `members_without_profile`: listed with a generated nickname; their profile row is created when they next open Friends.

### F. Registered people who are in no group (so are on no board)

```
SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM users u WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)) AS in_no_group
```

- Someone who says "I am not on the board" but is in `in_no_group` never joined (or left, or their group was deleted
  when its last member left). Use Friends > Super admin tools, search for them and read their group rows.

## Reading the result together

1. Run A. If `members` equals `expected_listed` for every group, the database is consistent.
2. Run B and C. Any non-zero orphan count, or a group at 60, is a data/limit cause rather than a display cause.
3. Run D to see how many scores carry the admin note.
4. After this change is deployed, a learner in a group of 15+ sees all `expected_listed` rows. If they still see fewer,
   ask them to press Refresh (the app keeps the last board for offline use) and compare with query A.

## What can still keep someone off a board (data, not code)

The code now lists every membership. Someone can still be missing from a board only because of the data:

1. **They have no membership row** for that group: they never joined, left, were removed by an admin, or the group was deleted
   when its last member left. Query F counts people in no group; in Super admin tools such a person shows "Not in any group".
2. **The owner's own account** is only on a board if it joined that group (the owner can manage every group without being a member).
   Query A's `members` counts memberships only, so the owner is not in it unless they joined.
3. **A second account**: the same person signed in with a different email (for example a school and a personal address) is a
   different user with their own memberships. Search both emails in Super admin tools.
4. **A full group** (60 members): new people are told "This group is full" and are not added. Query C.
5. **Orphan rows** (a membership whose user or group no longer exists): they add to a count but can never show a person. Query B.
6. **A stale device**: an app that is offline shows its last saved board until Refresh.

To see the exact people involved without emails, count first (queries A to F above), then use Super admin tools (Friends, owner
only) to search by nickname or email and read the person's group rows.
