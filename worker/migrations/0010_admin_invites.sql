-- One-time admin invite links (additive; apply by hand before deploying the code that uses it:
--   npx wrangler d1 migrations apply tctrainer --remote).
-- Without this table /api/super/admin-invites and /api/admin-invites/redeem answer 503 'unavailable' (the rest of the app,
-- including Admins and teacher requests, is unaffected).
-- Only the super admin creates, lists and revokes invites (worker/routes/adminInvites.ts). The link carries a random
-- 256-bit token in the URL fragment; only token_hash (an HMAC-SHA256 of the token keyed by AUTH_SECRET) is stored, never the
-- token itself, so this table alone cannot be turned back into working links.
-- created_by: the super admin's email at the time (like admin_grants.granted_by).
-- used_by: the account that redeemed it; SET NULL when that account is deleted (the invite stays "used").
-- Redeeming is single use: one UPDATE ... WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now.
-- Rows are removed by the daily retention job 90 days after they expire.
CREATE TABLE admin_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  revoked_at INTEGER
);
CREATE INDEX admin_invites_created ON admin_invites(created_at);
