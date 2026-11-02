-- Roles (additive). The super admin is NOT stored here: it comes from the SUPER_ADMIN_EMAIL variable and is
-- derived at request time, so it can never be demoted. Everyone else is a plain user unless their email is in this
-- table. Keyed by email (already lower-cased by the app), so an invite for an address that has not signed up yet is
-- just a row: it takes effect the first time that address signs in, with no extra step.
CREATE TABLE admin_grants (
  email TEXT PRIMARY KEY,
  granted_by TEXT NOT NULL,   -- the super admin's email at the time
  created INTEGER NOT NULL
);
