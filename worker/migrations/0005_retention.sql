-- Retention (additive). users.last_active: when the learner last signed in or used the app (written at most
-- once a day). users.warned_at: when the "your account will be deleted" email was sent (NULL = not warned;
-- cleared whenever the learner is active again).
ALTER TABLE users ADD COLUMN last_active INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN warned_at INTEGER;
-- Backfill: the latest session use, or account creation if that is later (or there is no session).
UPDATE users SET last_active = MAX(created, COALESCE((SELECT MAX(last_used) FROM sessions WHERE sessions.user_id = users.id), 0));
CREATE INDEX users_last_active ON users(last_active);
CREATE INDEX weekly_scores_updated ON weekly_scores(updated);
