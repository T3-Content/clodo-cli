CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE INDEX devices_token_hash_idx ON devices(token_hash);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  created_by_device_id TEXT NOT NULL,
  clodo_job_id TEXT UNIQUE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  credits_cap INTEGER,
  request_json TEXT NOT NULL,
  result_json TEXT,
  error_json TEXT,
  clodo_request_id TEXT,
  webhook_delivery_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (created_by_device_id) REFERENCES devices(id)
);

CREATE INDEX jobs_clodo_job_id_idx ON jobs(clodo_job_id);
CREATE INDEX jobs_updated_at_idx ON jobs(updated_at);
CREATE INDEX jobs_expires_at_idx ON jobs(expires_at);
