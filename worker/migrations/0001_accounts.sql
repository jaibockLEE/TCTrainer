-- Accounts, sync and leaderboard. Applied with `wrangler d1 migrations apply` (see app/README.md).
-- Only email, display name, progress pages and weekly scores are stored.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,      -- per-user monotone sync cursor
  epoch INTEGER NOT NULL DEFAULT 0,    -- bumped by "reset progress"
  deleted INTEGER NOT NULL DEFAULT 0
);

-- Sign-in codes: only an HMAC of the code is kept.
CREATE TABLE otp (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);

-- Sessions: only a SHA-256 of the cookie token is kept.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires);

-- Rate-limit counters (key = e.g. "otp:email:<hash>:<hour>"), cleaned by age.
CREATE TABLE rate (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
CREATE INDEX rate_window ON rate(window_start);

-- Packed synced state: a few rows per user, not a row per card.
CREATE TABLE pages (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cards','mastery','days','lessons','reviews')),
  page INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  seq INTEGER NOT NULL,                -- users.seq at the last write (for pull cursors)
  data TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, page)
);
CREATE INDEX pages_seq ON pages(user_id, seq);

CREATE TABLE profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  emoji TEXT NOT NULL,
  opted_in INTEGER NOT NULL DEFAULT 0,
  hide_rank INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL
);

CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,      -- join code, stored hashed, rotatable
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  xp_ranking INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);

CREATE TABLE memberships (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX memberships_user ON memberships(user_id);

CREATE TABLE weekly_scores (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week TEXT NOT NULL,                  -- the learner's own week string, e.g. 2026-W44
  xp INTEGER NOT NULL DEFAULT 0,
  active_days INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, week)
);
CREATE INDEX weekly_scores_week ON weekly_scores(week, xp DESC);
