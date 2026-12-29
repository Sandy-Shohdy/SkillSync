-- Apply to a database that has the base SkillSync tables.
BEGIN;

-- This fails safely if legacy accounts differ only by email case. Resolve the
-- accounts with their owners before retrying; do not merge them automatically.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_case_insensitive ON users (lower(email));
ALTER TABLE users ADD COLUMN IF NOT EXISTS "emailVerifiedAt" timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS "sessionVersion" integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS auth_tokens (
  digest varchar(64) PRIMARY KEY,
  purpose varchar NOT NULL,
  email varchar NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "userId" uuid,
  "sessionVersion" integer
);
CREATE INDEX IF NOT EXISTS auth_tokens_expiration ON auth_tokens ("expiresAt");

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  "key" varchar(64) PRIMARY KEY,
  attempts integer NOT NULL,
  "expiresAt" timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_expiration ON auth_rate_limits ("expiresAt");

COMMIT;
