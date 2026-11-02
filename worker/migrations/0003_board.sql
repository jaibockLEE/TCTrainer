-- Leaderboard additions (additive; applied once by the migration runner).
-- Existing columns are reused: profiles.opted_in = "visible" (opt-in, default 0), profiles.hide_rank,
-- profiles.emoji = avatar, profiles.nickname = the generated default nickname.
-- profiles.custom_nick: a validated custom nickname (only ever set when ALLOW_CUSTOM_NAMES is '1').
ALTER TABLE profiles ADD COLUMN custom_nick TEXT;
-- memberships.role: 'owner' | 'member'.
ALTER TABLE memberships ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
-- weekly_scores.flagged: the plausibility checks failed for that week (shown to the learner only).
-- weekly_scores.week now holds the Monday date, e.g. 2026-11-02; active_days is also the "steady" score.
ALTER TABLE weekly_scores ADD COLUMN flagged INTEGER NOT NULL DEFAULT 0;
-- A member's report of another member's custom nickname; it hides that nickname in that group until the owner clears it.
CREATE TABLE reports (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY (group_id, target_id, reporter_id)
);
CREATE INDEX reports_reporter ON reports(reporter_id);
CREATE INDEX groups_owner ON groups(owner_id);
CREATE INDEX memberships_group_joined ON memberships(group_id, joined);
CREATE INDEX weekly_scores_week_user ON weekly_scores(week, user_id);
