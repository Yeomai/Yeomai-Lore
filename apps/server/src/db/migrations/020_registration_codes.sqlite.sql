CREATE TABLE IF NOT EXISTS registration_codes (
  id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  code_hash TEXT,
  expires_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS registration_codes_email_time
  ON registration_codes(email_hash, requested_at);
CREATE INDEX IF NOT EXISTS registration_codes_time
  ON registration_codes(requested_at);
