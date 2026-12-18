-- UTC wall-clock values in timestamp(3) columns must be independent of
-- connection pooling. Scope the setting to each trigger invocation only.
-- Preserve all existing guard logic, including the seal and membership checks.
BEGIN;
ALTER FUNCTION v3_guard_version() SET TimeZone TO 'UTC';
ALTER FUNCTION v3_guard_result() SET TimeZone TO 'UTC';
ALTER FUNCTION v3_guard_result_link() SET TimeZone TO 'UTC';
ALTER FUNCTION v3_guard_idempotency() SET TimeZone TO 'UTC';

-- Change defaults only. Historical timestamps have no recoverable source zone.
ALTER TABLE "bib_change_histories" ALTER COLUMN "changed_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "payment_transactions" ALTER COLUMN "transaction_time" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "idempotency_records" ALTER COLUMN "created_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "complaint_orders" ALTER COLUMN "created_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "leaderboard_versions" ALTER COLUMN "created_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "audit_logs" ALTER COLUMN "created_at" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
COMMIT;
