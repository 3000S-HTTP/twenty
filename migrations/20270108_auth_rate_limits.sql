-- Per-operation fixed windows. No account identifiers or raw IPs are stored.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  action TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (action, ip_hash)
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);
