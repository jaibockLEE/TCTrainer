-- User feedback (additive; apply by hand before deploying the code that uses it:
--   npx wrangler d1 migrations apply tctrainer --remote).
-- Without this table POST /api/feedback and /api/admin/feedback answer 503 'unavailable' (the rest of the app is unaffected).
-- message: plain text, cleaned and validated by the Worker (10 to 2000 characters); never rendered as HTML.
-- account_id: set only from a valid session (never from the request body); the row goes away with the account.
-- ip_key: an HMAC of the caller's rate-limit bucket (IPv4 address or IPv6 /64) keyed by AUTH_SECRET, never the raw address.
-- day: the UTC day number (created_at / 86400000), for the per-address and per-account daily caps.
-- Rows older than 365 days are removed by the daily retention job.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  day INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'idea', 'content', 'other')),
  message TEXT NOT NULL,
  account_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  ip_key TEXT NOT NULL,
  user_agent TEXT,
  app_version TEXT,
  lang TEXT,
  read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1))
);
CREATE INDEX feedback_created ON feedback(created_at);
CREATE INDEX feedback_ip_day ON feedback(ip_key, day);
CREATE INDEX feedback_account_day ON feedback(account_id, day) WHERE account_id IS NOT NULL;
