BEGIN;
-- Fail rather than silently round historical distances during Float -> Decimal conversion.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM leaderboard_versions WHERE status='PUBLISHED' AND published_at IS NULL) THEN
    RAISE EXCEPTION 'Published legacy versions need their actual publication timestamp before API v3 migration';
  END IF;
  IF EXISTS (SELECT 1 FROM race_distances WHERE distance_km <= 0 OR distance_km >= 1000 OR abs(distance_km - round(distance_km::numeric,4)::double precision) > 0.000000001)
     OR EXISTS (SELECT 1 FROM checkpoints WHERE cumulative_distance_km < 0 OR cumulative_distance_km >= 1000 OR abs(cumulative_distance_km - round(cumulative_distance_km::numeric,4)::double precision) > 0.000000001) THEN
    RAISE EXCEPTION 'Review distance precision/range before applying API v3 migration';
  END IF;
END $$;
-- CreateEnum
CREATE TYPE "SnapshotState" AS ENUM ('LEGACY_UNVERIFIED', 'CAPTURED');

-- CreateEnum
CREATE TYPE "ResultTimingPrecision" AS ENUM ('LEGACY_SECONDS', 'MILLISECONDS');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('LEGACY_UNVERIFIED', 'HELD', 'CONFIRMED', 'EXPIRED', 'RELEASED', 'WAITLIST');

-- CreateEnum
CREATE TYPE "CorrectionAction" AS ENUM ('SUPPLEMENT_STATION_TIME', 'UPDATE_STATION_TIME', 'UPDATE_COMPETITION_STATUS', 'UPDATE_GUN_START', 'UPDATE_CLASSIFICATION', 'SWAP_OR_REBIND_CHIP_BIB');

-- CreateEnum
CREATE TYPE "WebhookProcessingStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'REJECTED', 'FAILED');

-- CreateEnum
CREATE TYPE "OutboxJobType" AS ENUM ('GENERATE_CERT_PDF', 'SEND_AFFECTED_NOTIFICATIONS', 'SEND_NOTIFICATION');

-- CreateEnum
CREATE TYPE "OutboxJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'DEAD_LETTER', 'CANCELED');

-- CreateEnum
CREATE TYPE "IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "RefundReason" AS ENUM ('LATE_PAYMENT_NO_CAPACITY', 'OVERPAYMENT', 'REGISTRATION_REJECTED', 'RACE_CANCELED', 'OTHER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.



-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.



-- AlterEnum

-- AlterTable
ALTER TABLE "race_distances" ADD COLUMN     "current_leaderboard_version_id" TEXT,
ADD COLUMN     "first_published_at" TIMESTAMP(3),
ALTER COLUMN "distance_km" SET DATA TYPE DECIMAL(7,4);

-- AlterTable
ALTER TABLE "checkpoints" ALTER COLUMN "cumulative_distance_km" SET DATA TYPE DECIMAL(7,4);

-- AlterTable
ALTER TABLE "registration_orders" ADD COLUMN     "age_group_id_snapshot" TEXT,
ADD COLUMN     "age_group_label_snapshot" TEXT,
ADD COLUMN     "age_group_max_snapshot" INTEGER,
ADD COLUMN     "age_group_min_snapshot" INTEGER,
ADD COLUMN     "age_on_race_day_snapshot" INTEGER,
ADD COLUMN     "amount_due" DECIMAL(12,2),
ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'VND',
ADD COLUMN     "gender_category_snapshot" "Gender",
ADD COLUMN     "payment_expires_at" TIMESTAMP(3),
ADD COLUMN     "reservation_status" "ReservationStatus" NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
ADD COLUMN     "settled_payment_transaction_id" TEXT,
ADD COLUMN     "snapshot_captured_at" TIMESTAMP(3),
ADD COLUMN     "snapshot_state" "SnapshotState" NOT NULL DEFAULT 'LEGACY_UNVERIFIED';

-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'VND';

-- AlterTable
ALTER TABLE "online_payments" ADD COLUMN     "provider_transaction_id" TEXT,
ALTER COLUMN "idempotency_key" DROP NOT NULL;

-- AlterTable
ALTER TABLE "leaderboard_versions" ADD COLUMN     "correction_action" "CorrectionAction",
ADD COLUMN     "correction_payload" JSONB,
ADD COLUMN     "correction_reason" TEXT,
ADD COLUMN     "finalized_at" TIMESTAMP(3),
ADD COLUMN     "previous_version_id" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "athlete_results" ADD COLUMN     "age_group_id_snapshot" TEXT,
ADD COLUMN     "age_group_label_snapshot" TEXT,
ADD COLUMN     "age_group_max_snapshot" INTEGER,
ADD COLUMN     "age_group_min_snapshot" INTEGER,
ADD COLUMN     "age_on_race_day_snapshot" INTEGER,
ADD COLUMN     "chip_time_ms" BIGINT,
ADD COLUMN     "distance_km_snapshot" DECIMAL(7,4),
ADD COLUMN     "gender_category_snapshot" "Gender",
ADD COLUMN     "gun_start_time_snapshot" TIMESTAMP(3),
ADD COLUMN     "gun_time_ms" BIGINT,
ADD COLUMN     "snapshot_state" "SnapshotState" NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
ADD COLUMN     "timing_evidence" JSONB,
ADD COLUMN     "timing_precision" "ResultTimingPrecision" NOT NULL DEFAULT 'LEGACY_SECONDS',
ADD COLUMN     "wave_id_snapshot" TEXT;

-- AlterTable
ALTER TABLE "e_certificates" ADD COLUMN     "replaced_by_certificate_id" TEXT,
ADD COLUMN     "revocation_reason" TEXT;

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "signature_verified" BOOLEAN NOT NULL DEFAULT false,
    "status" "WebhookProcessingStatus" NOT NULL DEFAULT 'RECEIVED',
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "error_code" TEXT,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_jobs" (
    "id" TEXT NOT NULL,
    "type" "OutboxJobType" NOT NULL,
    "status" "OutboxJobStatus" NOT NULL DEFAULT 'PENDING',
    "deduplication_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "leaderboard_version_id" TEXT,
    "athlete_result_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "lease_token" UUID,
    "lease_expires_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "path" TEXT NOT NULL,
    "key" UUID NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "status" "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "response_status" INTEGER,
    "response_body" JSONB,
    "lease_token" UUID NOT NULL,
    "lease_expires_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_refunds" (
    "id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "deduplication_key" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'VND',
    "reason" "RefundReason" NOT NULL,
    "reason_detail" TEXT,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "external_reference" TEXT,
    "evidence_url" TEXT,
    "requested_by_user_id" TEXT,
    "processed_by_user_id" TEXT,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_webhook_events_status_received_at_idx" ON "payment_webhook_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "payment_webhook_events_transaction_id_idx" ON "payment_webhook_events"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_id_key" ON "payment_webhook_events"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_jobs_deduplication_key_key" ON "outbox_jobs"("deduplication_key");

-- CreateIndex
CREATE INDEX "outbox_jobs_status_available_at_idx" ON "outbox_jobs"("status", "available_at");

-- CreateIndex
CREATE INDEX "outbox_jobs_status_lease_expires_at_idx" ON "outbox_jobs"("status", "lease_expires_at");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_user_id_method_path_key_key" ON "idempotency_records"("user_id", "method", "path", "key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_refunds_deduplication_key_key" ON "payment_refunds"("deduplication_key");

-- CreateIndex
CREATE INDEX "payment_refunds_transaction_id_status_idx" ON "payment_refunds"("transaction_id", "status");

-- CreateIndex
CREATE INDEX "payment_refunds_status_created_at_idx" ON "payment_refunds"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "race_distances_current_leaderboard_version_id_key" ON "race_distances"("current_leaderboard_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "registration_orders_settled_payment_transaction_id_key" ON "registration_orders"("settled_payment_transaction_id");

-- CreateIndex
CREATE INDEX "registration_orders_reservation_status_payment_expires_at_idx" ON "registration_orders"("reservation_status", "payment_expires_at");

-- CreateIndex
CREATE INDEX "payment_transactions_registration_id_status_idx" ON "payment_transactions"("registration_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "online_payments_gateway_name_provider_transaction_id_key" ON "online_payments"("gateway_name", "provider_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_payments_transaction_id_gateway_name_key" ON "online_payments"("transaction_id", "gateway_name");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_versions_previous_version_id_key" ON "leaderboard_versions"("previous_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "e_certificates_replaced_by_certificate_id_key" ON "e_certificates"("replaced_by_certificate_id");

-- AddForeignKey
ALTER TABLE "race_distances" ADD CONSTRAINT "race_distances_current_leaderboard_version_id_fkey" FOREIGN KEY ("current_leaderboard_version_id") REFERENCES "leaderboard_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "registration_orders" ADD CONSTRAINT "registration_orders_age_group_id_snapshot_fkey" FOREIGN KEY ("age_group_id_snapshot") REFERENCES "age_groups"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "registration_orders" ADD CONSTRAINT "registration_orders_settled_payment_transaction_id_fkey" FOREIGN KEY ("settled_payment_transaction_id") REFERENCES "payment_transactions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leaderboard_versions" ADD CONSTRAINT "leaderboard_versions_previous_version_id_fkey" FOREIGN KEY ("previous_version_id") REFERENCES "leaderboard_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leaderboard_versions" ADD CONSTRAINT "leaderboard_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "athlete_results" ADD CONSTRAINT "athlete_results_age_group_id_snapshot_fkey" FOREIGN KEY ("age_group_id_snapshot") REFERENCES "age_groups"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "e_certificates" ADD CONSTRAINT "e_certificates_replaced_by_certificate_id_fkey" FOREIGN KEY ("replaced_by_certificate_id") REFERENCES "e_certificates"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_transaction_id_provider_fkey" FOREIGN KEY ("transaction_id", "provider") REFERENCES "online_payments"("transaction_id", "gateway_name") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_leaderboard_version_id_fkey" FOREIGN KEY ("leaderboard_version_id") REFERENCES "leaderboard_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_athlete_result_id_fkey" FOREIGN KEY ("athlete_result_id") REFERENCES "athlete_results"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_processed_by_user_id_fkey" FOREIGN KEY ("processed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Restore defaults for NEW data only; old missing facts stay explicitly unverified.
ALTER TABLE registration_orders ALTER COLUMN snapshot_state SET DEFAULT 'CAPTURED', ALTER COLUMN reservation_status SET DEFAULT 'HELD';
ALTER TABLE athlete_results ALTER COLUMN snapshot_state SET DEFAULT 'CAPTURED', ALTER COLUMN timing_precision SET DEFAULT 'MILLISECONDS';
ALTER TABLE leaderboard_versions ALTER COLUMN updated_at DROP DEFAULT;
UPDATE race_distances d SET current_leaderboard_version_id = (
  SELECT id FROM leaderboard_versions WHERE distance_id=d.id ORDER BY version_number DESC LIMIT 1
), first_published_at = (
  SELECT min(published_at) FROM leaderboard_versions WHERE distance_id=d.id AND published_at IS NOT NULL
);
-- Legacy rounded seconds cannot be converted back to accurate original milliseconds.
-- Legacy prices/classification must be reconciled from evidence; no current-profile backfill.
-- Domains which Prisma 6 does not express. Keep these in migrations, not db push.
ALTER TABLE race_distances ADD CONSTRAINT v3_distance_positive CHECK (distance_km > 0);
ALTER TABLE checkpoints ADD CONSTRAINT v3_checkpoint_distance CHECK (cumulative_distance_km >= 0 AND (checkpoint_type <> 'START' OR cumulative_distance_km=0));
ALTER TABLE registration_orders ADD CONSTRAINT v3_order_snapshot CHECK (
  snapshot_state = 'LEGACY_UNVERIFIED' OR (
    amount_due IS NOT NULL AND amount_due >= 0 AND amount_due = trunc(amount_due)
    AND currency = 'VND' AND snapshot_captured_at IS NOT NULL
    AND gender_category_snapshot IS NOT NULL AND gender_category_snapshot IN ('MALE','FEMALE')
    AND age_on_race_day_snapshot IS NOT NULL AND age_group_id_snapshot IS NOT NULL
    AND age_group_label_snapshot IS NOT NULL AND length(trim(age_group_label_snapshot))>0
    AND age_group_min_snapshot IS NOT NULL AND age_group_max_snapshot IS NOT NULL
    AND age_group_min_snapshot >= 0 AND age_group_max_snapshot >= age_group_min_snapshot
    AND age_on_race_day_snapshot BETWEEN age_group_min_snapshot AND age_group_max_snapshot
    AND reservation_status <> 'LEGACY_UNVERIFIED'
  )
);
ALTER TABLE registration_orders ADD CONSTRAINT v3_hold_expiry CHECK (reservation_status <> 'HELD' OR (payment_expires_at IS NOT NULL AND payment_expires_at > created_at));
ALTER TABLE payment_transactions ADD CONSTRAINT v3_payment_money CHECK (currency='VND' AND amount >= 0 AND amount=trunc(amount)) NOT VALID;
ALTER TABLE athlete_results ADD CONSTRAINT v3_result_snapshot CHECK (
  snapshot_state = 'LEGACY_UNVERIFIED' OR (
    gender_category_snapshot IS NOT NULL AND gender_category_snapshot IN ('MALE','FEMALE')
    AND age_on_race_day_snapshot IS NOT NULL AND age_group_id_snapshot IS NOT NULL
    AND age_group_label_snapshot IS NOT NULL AND length(trim(age_group_label_snapshot))>0
    AND age_group_min_snapshot IS NOT NULL AND age_group_max_snapshot IS NOT NULL
    AND age_group_min_snapshot >= 0 AND age_group_max_snapshot >= age_group_min_snapshot
    AND age_on_race_day_snapshot BETWEEN age_group_min_snapshot AND age_group_max_snapshot
    AND distance_km_snapshot IS NOT NULL AND distance_km_snapshot > 0
  )
);
ALTER TABLE athlete_results ADD CONSTRAINT v3_result_times CHECK (
  timing_precision='LEGACY_SECONDS' OR (
    (chip_time_ms IS NULL OR chip_time_ms >= 0) AND (gun_time_ms IS NULL OR gun_time_ms >= 0)
    AND chip_time_seconds IS NOT DISTINCT FROM ceil(chip_time_ms::numeric/1000)::bigint
    AND gun_time_seconds IS NOT DISTINCT FROM ceil(gun_time_ms::numeric/1000)::bigint
    AND (competition_status <> 'FINISHED' OR (chip_time_ms IS NOT NULL AND gun_time_ms IS NOT NULL AND wave_id_snapshot IS NOT NULL AND gun_start_time_snapshot IS NOT NULL))
    AND (competition_status='FINISHED' OR (gender_rank IS NULL AND age_group_rank IS NULL))
  )
);
ALTER TABLE athlete_results ADD CONSTRAINT v3_result_evidence CHECK (timing_evidence IS NULL OR jsonb_typeof(timing_evidence)='object');
ALTER TABLE payment_webhook_events ADD CONSTRAINT v3_webhook_domain CHECK (
  payload_hash ~ '^[0-9a-f]{64}$' AND length(trim(provider))>0 AND length(trim(event_id))>0
  AND (status <> 'PROCESSED' OR (signature_verified AND processed_at IS NOT NULL))
);
ALTER TABLE outbox_jobs ADD CONSTRAINT v3_outbox_domain CHECK (
  attempts >= 0 AND max_attempts > 0 AND attempts <= max_attempts AND length(trim(deduplication_key)) > 0
  AND ((status='PROCESSING' AND locked_by IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR (status<>'PROCESSING' AND locked_by IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL))
  AND (status <> 'COMPLETED' OR completed_at IS NOT NULL)
  AND (type <> 'GENERATE_CERT_PDF' OR (leaderboard_version_id IS NOT NULL AND athlete_result_id IS NOT NULL))
);
ALTER TABLE idempotency_records ADD CONSTRAINT v3_idempotency_domain CHECK (
  request_hash ~ '^[0-9a-f]{64}$' AND method IN ('POST','PUT','PATCH','DELETE') AND left(path,1)='/'
  AND expires_at>created_at AND lease_expires_at>created_at AND lease_expires_at<=expires_at
  AND (status <> 'COMPLETED' OR (response_status IS NOT NULL AND response_status BETWEEN 200 AND 599))
  AND (status <> 'IN_PROGRESS' OR (response_status IS NULL AND response_body IS NULL))
);
ALTER TABLE payment_refunds ADD CONSTRAINT v3_refund_domain CHECK (
  amount>0 AND amount=trunc(amount) AND currency='VND' AND length(trim(deduplication_key))>0
  AND (status <> 'SUCCEEDED' OR (completed_at IS NOT NULL AND processed_by_user_id IS NOT NULL AND external_reference IS NOT NULL AND length(trim(external_reference))>0))
);

-- Price snapshots and legacy markers cannot silently change. Classification corrections
-- are captured per result version; registration snapshots describe registration-time facts.
CREATE FUNCTION v3_guard_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment payment_transactions%ROWTYPE;
BEGIN
  IF TG_OP='INSERT' AND NEW.snapshot_state <> 'CAPTURED' THEN RAISE EXCEPTION 'New orders require captured snapshots'; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.snapshot_state='CAPTURED' AND ROW(NEW.snapshot_state,NEW.amount_due,NEW.currency,NEW.snapshot_captured_at,NEW.gender_category_snapshot,NEW.age_on_race_day_snapshot,NEW.age_group_id_snapshot,NEW.age_group_label_snapshot,NEW.age_group_min_snapshot,NEW.age_group_max_snapshot)
      IS DISTINCT FROM ROW(OLD.snapshot_state,OLD.amount_due,OLD.currency,OLD.snapshot_captured_at,OLD.gender_category_snapshot,OLD.age_on_race_day_snapshot,OLD.age_group_id_snapshot,OLD.age_group_label_snapshot,OLD.age_group_min_snapshot,OLD.age_group_max_snapshot) THEN
      RAISE EXCEPTION 'Registration-time snapshots are immutable';
    END IF;
    IF OLD.settled_payment_transaction_id IS NOT NULL AND NEW.settled_payment_transaction_id IS DISTINCT FROM OLD.settled_payment_transaction_id THEN RAISE EXCEPTION 'Settled payment cannot be replaced'; END IF;
    IF OLD.payment_status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') AND NEW.payment_status NOT IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN RAISE EXCEPTION 'Cannot downgrade a settled order to unpaid'; END IF;
  END IF;
  IF NEW.settled_payment_transaction_id IS NOT NULL THEN
    SELECT * INTO payment FROM payment_transactions WHERE id=NEW.settled_payment_transaction_id FOR UPDATE;
    IF NOT FOUND OR payment.registration_id <> NEW.id OR payment.currency <> NEW.currency OR payment.amount IS DISTINCT FROM NEW.amount_due OR payment.status <> 'SUCCESS' THEN
      RAISE EXCEPTION 'Settlement must reference a successful matching payment attempt of this order';
    END IF;
  END IF;
  IF NEW.snapshot_state='CAPTURED' AND NEW.payment_status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') AND NEW.amount_due>0 AND NEW.settled_payment_transaction_id IS NULL THEN
    RAISE EXCEPTION 'Paid orders require the settled payment attempt';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_order BEFORE INSERT OR UPDATE ON registration_orders FOR EACH ROW EXECUTE FUNCTION v3_guard_order();

CREATE FUNCTION v3_guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_row registration_orders%ROWTYPE;
BEGIN
  SELECT * INTO order_row FROM registration_orders WHERE id=NEW.registration_id FOR UPDATE;
  IF order_row.snapshot_state='CAPTURED' AND (NEW.amount IS DISTINCT FROM order_row.amount_due OR NEW.currency <> order_row.currency) THEN RAISE EXCEPTION 'Attempt must use order price snapshot'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.registration_id,NEW.amount,NEW.currency) IS DISTINCT FROM ROW(OLD.registration_id,OLD.amount,OLD.currency) THEN RAISE EXCEPTION 'Payment identity and amount are immutable'; END IF;
    IF OLD.status IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED') AND NEW.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED') THEN RAISE EXCEPTION 'Cannot discard a captured payment'; END IF;
    IF order_row.settled_payment_transaction_id=NEW.id AND NEW.status<>'SUCCESS' THEN RAISE EXCEPTION 'Settled attempt must remain successful; refunds are separate records'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_payment BEFORE INSERT OR UPDATE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION v3_guard_payment();

-- Refund reservations serialize against their original payment. FAILED/CANCELED release
-- the reserved refund amount; REQUESTED/PROCESSING/SUCCEEDED all count against the cap.
CREATE FUNCTION v3_guard_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment payment_transactions%ROWTYPE; reserved numeric;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund history cannot be deleted; cancel the request'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.transaction_id,NEW.deduplication_key,NEW.amount,NEW.currency,NEW.reason,NEW.requested_by_user_id,NEW.created_at) IS DISTINCT FROM ROW(OLD.transaction_id,OLD.deduplication_key,OLD.amount,OLD.currency,OLD.reason,OLD.requested_by_user_id,OLD.created_at) THEN RAISE EXCEPTION 'Refund request identity and amount are immutable'; END IF;
    IF OLD.status='SUCCEEDED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Completed refunds are immutable'; END IF;
  END IF;
  SELECT * INTO payment FROM payment_transactions WHERE id=NEW.transaction_id FOR UPDATE;
  IF NOT FOUND OR payment.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED') OR payment.currency<>NEW.currency THEN RAISE EXCEPTION 'Refund requires a captured payment in the same currency'; END IF;
  SELECT coalesce(sum(amount),0) INTO reserved FROM payment_refunds WHERE transaction_id=NEW.transaction_id AND id<>NEW.id AND status IN ('REQUESTED','PROCESSING','SUCCEEDED');
  IF NEW.status IN ('REQUESTED','PROCESSING','SUCCEEDED') AND reserved+NEW.amount>payment.amount THEN RAISE EXCEPTION 'Refund total exceeds captured payment'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_refund BEFORE INSERT OR UPDATE OR DELETE ON payment_refunds FOR EACH ROW EXECUTE FUNCTION v3_guard_refund();

CREATE FUNCTION v3_guard_webhook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Webhook evidence cannot be deleted'; END IF;
  IF ROW(NEW.id,NEW.provider,NEW.event_id,NEW.transaction_id,NEW.payload,NEW.payload_hash,NEW.received_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.provider,OLD.event_id,OLD.transaction_id,OLD.payload,OLD.payload_hash,OLD.received_at) THEN RAISE EXCEPTION 'Webhook event identity and payload are immutable'; END IF;
  IF OLD.status='PROCESSED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Processed webhook cannot be replayed as a new event'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_webhook BEFORE UPDATE OR DELETE ON payment_webhook_events FOR EACH ROW EXECUTE FUNCTION v3_guard_webhook();

CREATE FUNCTION v3_guard_idempotency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.expires_at > CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Cannot delete an unexpired idempotency record'; END IF;
    RETURN OLD;
  END IF;
  IF ROW(NEW.user_id,NEW.method,NEW.path,NEW.key,NEW.request_hash,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.user_id,OLD.method,OLD.path,OLD.key,OLD.request_hash,OLD.created_at,OLD.expires_at) THEN RAISE EXCEPTION 'Idempotency key identity and request hash are immutable'; END IF;
  IF OLD.status='COMPLETED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Completed idempotency response is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_idempotency BEFORE UPDATE OR DELETE ON idempotency_records FOR EACH ROW EXECUTE FUNCTION v3_guard_idempotency();

CREATE FUNCTION v3_guard_distance_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.first_published_at IS NOT NULL AND NEW.first_published_at IS DISTINCT FROM OLD.first_published_at THEN RAISE EXCEPTION 'First publication time is immutable'; END IF;
  IF OLD.first_published_at IS NULL AND NEW.first_published_at IS NOT NULL AND NEW.first_published_at IS DISTINCT FROM (SELECT min(published_at) FROM leaderboard_versions WHERE distance_id=NEW.id AND status='PUBLISHED') THEN RAISE EXCEPTION 'First publication time must come from a published version'; END IF;
  IF NEW.current_leaderboard_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leaderboard_versions WHERE id=NEW.current_leaderboard_version_id AND distance_id=NEW.id) THEN RAISE EXCEPTION 'Current version belongs to another distance'; END IF;
  IF OLD.current_leaderboard_version_id IS NOT NULL AND NEW.current_leaderboard_version_id IS DISTINCT FROM OLD.current_leaderboard_version_id THEN
    IF NEW.current_leaderboard_version_id IS NULL OR
      (SELECT version_number FROM leaderboard_versions WHERE id=NEW.current_leaderboard_version_id) <= (SELECT version_number FROM leaderboard_versions WHERE id=OLD.current_leaderboard_version_id) THEN RAISE EXCEPTION 'Current version cannot move backwards'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_distance_version BEFORE UPDATE ON race_distances FOR EACH ROW EXECUTE FUNCTION v3_guard_distance_version();

-- Build all versions as PROVISIONAL, then seal in the SAME correction transaction.
-- This permits child creation while forbidding additions to an already sealed board.
CREATE FUNCTION v3_guard_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous leaderboard_versions%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Result version history cannot be deleted'; END IF;
  PERFORM 1 FROM race_distances WHERE id=NEW.distance_id FOR UPDATE;
  IF TG_OP='INSERT' THEN
    SELECT * INTO previous FROM leaderboard_versions WHERE distance_id=NEW.distance_id ORDER BY version_number DESC LIMIT 1;
    IF NEW.status<>'PROVISIONAL' THEN RAISE EXCEPTION 'Build a version provisionally before sealing'; END IF;
    IF previous.id IS NULL THEN
      IF NEW.version_number<>1 OR NEW.previous_version_id IS NOT NULL THEN RAISE EXCEPTION 'First version must be v1 without a predecessor'; END IF;
    ELSE
      IF previous.status NOT IN ('FINAL','PUBLISHED') OR NEW.previous_version_id IS DISTINCT FROM previous.id OR NEW.version_number<>previous.version_number+1 THEN RAISE EXCEPTION 'Correction must extend the latest sealed version'; END IF;
      IF NEW.correction_action IS NULL OR NEW.correction_reason IS NULL OR length(trim(NEW.correction_reason))=0 OR NEW.created_by_user_id IS NULL OR NEW.correction_payload IS NULL THEN RAISE EXCEPTION 'Correction requires action, payload, actor and reason'; END IF;
    END IF;
  ELSE
    IF (SELECT current_leaderboard_version_id FROM race_distances WHERE id=NEW.distance_id) IS DISTINCT FROM NEW.id THEN RAISE EXCEPTION 'Only the current version can change state'; END IF;
    IF ROW(NEW.id,NEW.distance_id,NEW.version_number,NEW.previous_version_id,NEW.correction_action,NEW.correction_reason,NEW.correction_payload,NEW.created_by_user_id,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.distance_id,OLD.version_number,OLD.previous_version_id,OLD.correction_action,OLD.correction_reason,OLD.correction_payload,OLD.created_by_user_id,OLD.created_at) THEN RAISE EXCEPTION 'Version identity and correction metadata are immutable'; END IF;
    IF OLD.status='PUBLISHED' THEN RAISE EXCEPTION 'Published version is immutable; create a correction'; END IF;
    IF OLD.status='FINAL' AND (NEW.status<>'PUBLISHED' OR ROW(NEW.finalized_at,NEW.is_force_finalized,NEW.finalize_reason) IS DISTINCT FROM ROW(OLD.finalized_at,OLD.is_force_finalized,OLD.finalize_reason)) THEN RAISE EXCEPTION 'Final version only permits publication'; END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status='PROVISIONAL' AND NEW.status='VERIFIED') OR
      (OLD.status='VERIFIED' AND NEW.status IN ('PROVISIONAL','FINAL')) OR
      (OLD.status='FINAL' AND NEW.status='PUBLISHED')
    ) THEN RAISE EXCEPTION 'Invalid result-board state transition'; END IF;
    IF NEW.status='FINAL' THEN
      IF NEW.is_force_finalized AND (NEW.finalize_reason IS NULL OR length(trim(NEW.finalize_reason))=0) THEN RAISE EXCEPTION 'Forced finalization requires reason'; END IF;
      IF EXISTS (SELECT 1 FROM leaderboard_entries e JOIN athlete_results r ON r.id=e.athlete_result_id WHERE e.leaderboard_version_id=NEW.id AND (
        r.competition_status NOT IN ('FINISHED','DNS','DNF','DSQ') OR r.snapshot_state<>'CAPTURED' OR r.timing_precision<>'MILLISECONDS'
        OR (r.competition_status='FINISHED' AND (r.gender_rank IS NULL OR r.age_group_rank IS NULL OR r.timing_evidence IS NULL))
      )) THEN RAISE EXCEPTION 'Cannot seal incomplete or unresolved results'; END IF;
      IF NEW.previous_version_id IS NOT NULL AND EXISTS (
        SELECT registration_id FROM leaderboard_entries WHERE leaderboard_version_id=NEW.previous_version_id
        EXCEPT SELECT registration_id FROM leaderboard_entries WHERE leaderboard_version_id=NEW.id
      ) THEN RAISE EXCEPTION 'Correction must retain every registration in the previous version'; END IF;
      NEW.finalized_at := coalesce(NEW.finalized_at, CURRENT_TIMESTAMP);
    END IF;
  END IF;
  IF NEW.status='PUBLISHED' THEN NEW.published_at := coalesce(NEW.published_at,CURRENT_TIMESTAMP); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_version BEFORE INSERT OR UPDATE OR DELETE ON leaderboard_versions FOR EACH ROW EXECUTE FUNCTION v3_guard_version();

CREATE FUNCTION v3_track_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN UPDATE race_distances SET current_leaderboard_version_id=NEW.id WHERE id=NEW.distance_id; END IF;
  IF NEW.status='PUBLISHED' THEN UPDATE race_distances SET first_published_at=coalesce(first_published_at,NEW.published_at) WHERE id=NEW.distance_id; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER v3_track_version AFTER INSERT OR UPDATE ON leaderboard_versions FOR EACH ROW EXECUTE FUNCTION v3_track_version();

CREATE FUNCTION v3_require_complete_correction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE board leaderboard_versions%ROWTYPE; previous_status "LeaderboardStatus";
BEGIN
  SELECT * INTO board FROM leaderboard_versions WHERE id=NEW.id;
  IF board.previous_version_id IS NOT NULL THEN
    SELECT status INTO previous_status FROM leaderboard_versions WHERE id=board.previous_version_id;
    IF board.status IS DISTINCT FROM previous_status THEN RAISE EXCEPTION 'Correction must commit sealed with predecessor FINAL/PUBLISHED state'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER v3_complete_correction AFTER INSERT ON leaderboard_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_require_complete_correction();

CREATE FUNCTION v3_guard_result() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE board leaderboard_versions%ROWTYPE;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.snapshot_state<>'CAPTURED' OR NEW.timing_precision<>'MILLISECONDS' THEN RAISE EXCEPTION 'New results require snapshots and original millisecond timing'; END IF;
  ELSE
    SELECT v.* INTO board FROM leaderboard_versions v JOIN leaderboard_entries e ON e.leaderboard_version_id=v.id WHERE e.athlete_result_id=OLD.id FOR UPDATE OF v;
    IF board.status IN ('FINAL','PUBLISHED') THEN RAISE EXCEPTION 'Sealed result is immutable; create a correction'; END IF;
    IF TG_OP='UPDATE' AND NEW.id<>OLD.id THEN RAISE EXCEPTION 'Result identity is immutable'; END IF;
    IF TG_OP='UPDATE' AND ((OLD.snapshot_state='CAPTURED' AND NEW.snapshot_state<>'CAPTURED') OR (OLD.timing_precision='MILLISECONDS' AND NEW.timing_precision<>'MILLISECONDS')) THEN RAISE EXCEPTION 'Cannot downgrade result evidence'; END IF;
    IF board.status='VERIFIED' THEN UPDATE leaderboard_versions SET status='PROVISIONAL',updated_at=CURRENT_TIMESTAMP WHERE id=board.id; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_result BEFORE INSERT OR UPDATE OR DELETE ON athlete_results FOR EACH ROW EXECUTE FUNCTION v3_guard_result();

CREATE FUNCTION v3_guard_result_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE board leaderboard_versions%ROWTYPE; board_id text;
BEGIN
  IF TG_OP='UPDATE' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Result membership is immutable'; END IF;
  IF TG_OP='DELETE' THEN board_id:=OLD.leaderboard_version_id; ELSE board_id:=NEW.leaderboard_version_id; END IF;
  SELECT * INTO board FROM leaderboard_versions WHERE id=board_id FOR UPDATE;
  IF board.status IN ('FINAL','PUBLISHED') THEN RAISE EXCEPTION 'Cannot change membership of a sealed result board'; END IF;
  IF board.status='VERIFIED' THEN UPDATE leaderboard_versions SET status='PROVISIONAL',updated_at=CURRENT_TIMESTAMP WHERE id=board.id; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_result_link BEFORE INSERT OR UPDATE OR DELETE ON leaderboard_entries FOR EACH ROW EXECUTE FUNCTION v3_guard_result_link();

-- Deferred because order/result parents may be inserted before their ternary links.
CREATE FUNCTION v3_check_snapshot_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_id text; distance_id_value text; group_id text; gender_value "Gender"; captured boolean; group_row age_groups%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME IN ('registration_orders','registration_entries') THEN
    target_id:=coalesce(to_jsonb(NEW)->>'registration_id',to_jsonb(NEW)->>'id');
    SELECT o.age_group_id_snapshot,o.gender_category_snapshot,o.snapshot_state='CAPTURED',e.distance_id INTO group_id,gender_value,captured,distance_id_value FROM registration_orders o JOIN registration_entries e ON e.registration_id=o.id WHERE o.id=target_id;
  ELSE
    target_id:=coalesce(to_jsonb(NEW)->>'athlete_result_id',to_jsonb(NEW)->>'id');
    SELECT r.age_group_id_snapshot,r.gender_category_snapshot,r.snapshot_state='CAPTURED',v.distance_id INTO group_id,gender_value,captured,distance_id_value FROM athlete_results r JOIN leaderboard_entries e ON e.athlete_result_id=r.id JOIN leaderboard_versions v ON v.id=e.leaderboard_version_id WHERE r.id=target_id;
  END IF;
  IF captured THEN
    SELECT * INTO group_row FROM age_groups WHERE id=group_id FOR SHARE;
    IF NOT FOUND OR group_row.distance_id<>distance_id_value OR (group_row.gender_category IS NOT NULL AND group_row.gender_category<>gender_value) THEN RAISE EXCEPTION 'Classification group does not match distance/gender'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER v3_order_snapshot_scope AFTER INSERT OR UPDATE ON registration_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_snapshot_scope();
CREATE CONSTRAINT TRIGGER v3_entry_snapshot_scope AFTER INSERT OR UPDATE ON registration_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_snapshot_scope();
CREATE CONSTRAINT TRIGGER v3_result_snapshot_scope AFTER INSERT OR UPDATE ON athlete_results DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_snapshot_scope();
CREATE CONSTRAINT TRIGGER v3_result_link_snapshot_scope AFTER INSERT OR UPDATE ON leaderboard_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_snapshot_scope();

CREATE FUNCTION v3_guard_certificate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE result_record record; replacement record;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Certificate history cannot be deleted'; END IF;
  SELECT e.registration_id,e.leaderboard_version_id,v.version_number,v.status,d.current_leaderboard_version_id,r.competition_status INTO result_record
    FROM athlete_results r JOIN leaderboard_entries e ON e.athlete_result_id=r.id JOIN leaderboard_versions v ON v.id=e.leaderboard_version_id JOIN race_distances d ON d.id=v.distance_id WHERE r.id=NEW.athlete_result_id FOR UPDATE OF d;
  IF TG_OP='UPDATE' AND NEW.athlete_result_id<>OLD.athlete_result_id THEN RAISE EXCEPTION 'Certificate result identity is immutable'; END IF;
  IF NEW.validity_status='VALID' AND (result_record.competition_status IS DISTINCT FROM 'FINISHED' OR result_record.status NOT IN ('FINAL','PUBLISHED') OR result_record.leaderboard_version_id IS DISTINCT FROM result_record.current_leaderboard_version_id OR NEW.pdf_file_url IS NULL) THEN RAISE EXCEPTION 'Certificate requires current sealed FINISHED result; stale worker rejected'; END IF;
  IF NEW.validity_status='REVOKED' AND NEW.revoked_at IS NULL THEN RAISE EXCEPTION 'Revoked certificate requires timestamp'; END IF;
  IF NEW.replaced_by_certificate_id IS NOT NULL THEN
    SELECT e.registration_id,v.version_number INTO replacement FROM e_certificates c JOIN leaderboard_entries e ON e.athlete_result_id=c.athlete_result_id JOIN leaderboard_versions v ON v.id=e.leaderboard_version_id WHERE c.id=NEW.replaced_by_certificate_id;
    IF NEW.validity_status<>'REVOKED' OR replacement.registration_id IS DISTINCT FROM result_record.registration_id OR replacement.version_number<=result_record.version_number THEN RAISE EXCEPTION 'Replacement must be newer certificate for same registration'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_certificate BEFORE INSERT OR UPDATE OR DELETE ON e_certificates FOR EACH ROW EXECUTE FUNCTION v3_guard_certificate();

CREATE FUNCTION v3_guard_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.athlete_result_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leaderboard_entries WHERE athlete_result_id=NEW.athlete_result_id AND leaderboard_version_id=NEW.leaderboard_version_id) THEN RAISE EXCEPTION 'Outbox result must belong to pinned version'; END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.type,NEW.deduplication_key,NEW.payload,NEW.leaderboard_version_id,NEW.athlete_result_id) IS DISTINCT FROM ROW(OLD.type,OLD.deduplication_key,OLD.payload,OLD.leaderboard_version_id,OLD.athlete_result_id) THEN RAISE EXCEPTION 'Outbox business payload and version are immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER v3_guard_outbox BEFORE INSERT OR UPDATE ON outbox_jobs FOR EACH ROW EXECUTE FUNCTION v3_guard_outbox();

-- Cover status reopening and PENDING_CORRECTION, including child-before-link order.
DROP TRIGGER trg_check_single_open_complaint ON complaint_resolutions;
CREATE FUNCTION v3_check_open_complaint() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE registration_id_value text; complaint_id_value text;
BEGIN
  IF TG_TABLE_NAME='leaderboard_entries' THEN
    registration_id_value:=NEW.registration_id;
  ELSE
    complaint_id_value:=coalesce(to_jsonb(NEW)->>'complaint_id',to_jsonb(NEW)->>'id');
    SELECT e.registration_id INTO registration_id_value FROM complaint_resolutions c JOIN leaderboard_entries e ON e.athlete_result_id=c.athlete_result_id WHERE c.complaint_id=complaint_id_value;
  END IF;
  IF registration_id_value IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM registration_orders WHERE id=registration_id_value FOR UPDATE;
  IF (SELECT count(*) FROM complaint_orders o JOIN complaint_resolutions c ON c.complaint_id=o.id JOIN leaderboard_entries e ON e.athlete_result_id=c.athlete_result_id WHERE e.registration_id=registration_id_value AND o.resolution_status IN ('OPEN','IN_REVIEW','NEED_INFO','PENDING_CORRECTION'))>1 THEN RAISE EXCEPTION 'Only one open complaint per runner/distance'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER v3_open_complaint_parent AFTER INSERT OR UPDATE ON complaint_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_open_complaint();
CREATE CONSTRAINT TRIGGER v3_open_complaint_link AFTER INSERT OR UPDATE ON complaint_resolutions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_open_complaint();
CREATE CONSTRAINT TRIGGER v3_open_complaint_result AFTER INSERT OR UPDATE ON leaderboard_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v3_check_open_complaint();

COMMIT;
