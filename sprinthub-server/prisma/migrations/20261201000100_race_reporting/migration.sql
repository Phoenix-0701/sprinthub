ALTER TABLE race_notifications ADD COLUMN title TEXT;
CREATE INDEX race_notifications_user_id_read_at_created_at_idx ON race_notifications(user_id, read_at, created_at);
CREATE TABLE certificate_batches (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES leaderboard_versions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  background BYTEA NOT NULL,
  layout JSONB NOT NULL
);
CREATE UNIQUE INDEX certificate_batches_version_id_key ON certificate_batches(version_id);
CREATE TABLE certificate_templates (
  race_id TEXT PRIMARY KEY REFERENCES races(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  background BYTEA NOT NULL,
  layout JSONB NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL
);
