-- Per-chapter ("Focus") leaderboard (additive; applied once by the migration runner). See research/chapter-leaderboard-design.md.
-- user_lesson_weeks: the XP a learner earned in one week in one lesson ("2-3" = Book 2 Lesson 3), recomputed from the
-- synced days pages after each push (clamped by the same plausibility rules as weekly_scores). Stored once per user,
-- week and lesson; a group's focus board is ranked at read time by summing the lessons in its focus set.
CREATE TABLE user_lesson_weeks (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week TEXT NOT NULL,                  -- the Monday date, e.g. 2026-11-02 (same as weekly_scores.week)
  lesson_id TEXT NOT NULL,
  xp INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, week, lesson_id)
);
CREATE INDEX user_lesson_weeks_updated ON user_lesson_weeks(updated);

-- group_focus: the focus setting of a group, one row per change, keyed by the Monday it applies FROM. The setting in
-- force for any week is the row with the greatest week <= that week, so history is kept and "until changed" is the
-- default. lessons: JSON array of 1 to 5 lesson ids; enabled = 0 switches the focus off from that week.
CREATE TABLE group_focus (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  week TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  lessons TEXT NOT NULL DEFAULT '[]',
  updated INTEGER NOT NULL,
  PRIMARY KEY (group_id, week)
);
