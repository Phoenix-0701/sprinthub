-- Outbox timestamps are stored as UTC without a zone. A session with a local
-- timezone must not shift a newly queued job or change its ordering.
-- Existing timestamps have no source zone. Do not guess or rewrite them.
ALTER TABLE "outbox_jobs"
  ALTER COLUMN "available_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
  ALTER COLUMN "created_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
