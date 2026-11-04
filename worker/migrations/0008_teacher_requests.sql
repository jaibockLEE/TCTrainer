-- Teacher access requests (additive; apply by hand before deploying the code that uses it:
--   npx wrangler d1 migrations apply tctrainer --remote).
-- One row per account (user_id is the primary key), so there is at most one request open per person and a new
-- request after a decline or after admin access was removed reuses the same row. status: 'pending' (waiting for the
-- owner), 'approved' (the owner granted admin access through admin_grants) or 'declined'.
-- note: what the person wrote (at most 300 characters; validated by the Worker, not here). It is personal data the
-- super admin reads, so it goes away with the account (ON DELETE CASCADE) and is never shown to anyone else.
-- decided_by: the super admin's email at the time. The partial index keeps the owner's "pending" list one cheap read.
CREATE TABLE teacher_requests (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  created INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER
);
CREATE INDEX teacher_requests_pending ON teacher_requests(created) WHERE status = 'pending';
