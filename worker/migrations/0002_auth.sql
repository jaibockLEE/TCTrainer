-- Auth additions (additive; applied once by the migration runner).
-- users.age_confirmed: the learner ticked "I am 13 or older" when the account was created.
-- otp.confirm13: that tick, remembered between "start" and "verify" for a not-yet-existing account.
-- sessions.label: a short device name shown in the device list (sessions.device is the client device id).
ALTER TABLE users ADD COLUMN age_confirmed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE otp ADD COLUMN confirm13 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN label TEXT;
-- One session per device per user (a new sign-in on the same device replaces the old session).
CREATE UNIQUE INDEX sessions_user_device ON sessions(user_id, device);
