ALTER TABLE races ADD COLUMN seat_allocation_locked_at TIMESTAMP(3);
ALTER TABLE raw_chip_reads ADD COLUMN evidence_only BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE payment_transactions ADD COLUMN hold_expires_at_snapshot TIMESTAMP(3);

-- Preserve the first transition into the closed period, even after racing ends.
-- Historical closed races have no reliable transition timestamp.
CREATE FUNCTION track_seat_allocation_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('APPROVED','OPEN_REGISTRATION') THEN NEW.seat_allocation_locked_at := NULL;
  ELSIF NEW.status IN ('CLOSED_REGISTRATION','IN_PROGRESS','COMPLETED','CANCELED') AND
    (TG_OP='INSERT' OR OLD.status NOT IN ('CLOSED_REGISTRATION','IN_PROGRESS','COMPLETED','CANCELED')) THEN
    NEW.seat_allocation_locked_at := clock_timestamp() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER race_seat_allocation_lock BEFORE INSERT OR UPDATE OF status ON races
FOR EACH ROW EXECUTE FUNCTION track_seat_allocation_lock();

CREATE OR REPLACE FUNCTION v3_guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_row registration_orders%ROWTYPE;
BEGIN
  SELECT * INTO order_row FROM registration_orders WHERE id=NEW.registration_id FOR UPDATE;
  IF order_row.snapshot_state='CAPTURED' AND (NEW.amount IS DISTINCT FROM order_row.amount_due OR NEW.currency <> order_row.currency) THEN RAISE EXCEPTION 'Attempt must use order price snapshot'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.transaction_time,NEW.hold_expires_at_snapshot) IS DISTINCT FROM ROW(OLD.transaction_time,OLD.hold_expires_at_snapshot) THEN RAISE EXCEPTION 'Original payment hold is immutable'; END IF;
    IF ROW(NEW.registration_id,NEW.amount,NEW.currency) IS DISTINCT FROM ROW(OLD.registration_id,OLD.amount,OLD.currency) THEN RAISE EXCEPTION 'Payment identity and amount are immutable'; END IF;
    IF OLD.status IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF') AND NEW.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF') THEN RAISE EXCEPTION 'Cannot discard a captured payment'; END IF;
    IF order_row.settled_payment_transaction_id=NEW.id AND NEW.status<>'SUCCESS' THEN RAISE EXCEPTION 'Settled attempt must remain successful; refunds are separate records'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION v3_guard_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment payment_transactions%ROWTYPE; reserved numeric;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund history cannot be deleted; cancel the request'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.transaction_id,NEW.deduplication_key,NEW.amount,NEW.currency,NEW.reason,NEW.requested_by_user_id,NEW.created_at) IS DISTINCT FROM ROW(OLD.transaction_id,OLD.deduplication_key,OLD.amount,OLD.currency,OLD.reason,OLD.requested_by_user_id,OLD.created_at) THEN RAISE EXCEPTION 'Refund request identity and amount are immutable'; END IF;
    IF OLD.status='SUCCEEDED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Completed refunds are immutable'; END IF;
  END IF;
  SELECT * INTO payment FROM payment_transactions WHERE id=NEW.transaction_id FOR UPDATE;
  IF NOT FOUND OR payment.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF') OR payment.currency<>NEW.currency THEN RAISE EXCEPTION 'Refund requires a captured payment in the same currency'; END IF;
  SELECT coalesce(sum(amount),0) INTO reserved FROM payment_refunds WHERE transaction_id=NEW.transaction_id AND id<>NEW.id AND status IN ('REQUESTED','PROCESSING','SUCCEEDED');
  IF NEW.status IN ('REQUESTED','PROCESSING','SUCCEEDED') AND reserved+NEW.amount>payment.amount THEN RAISE EXCEPTION 'Refund total exceeds captured payment'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION v3_guard_version() RETURNS trigger LANGUAGE plpgsql AS $$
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
        r.competition_status NOT IN ('FINISHED','DNS','DNF','DSQ','WAVE_CANCELED') OR r.snapshot_state<>'CAPTURED' OR r.timing_precision<>'MILLISECONDS'
        OR (r.competition_status='WAVE_CANCELED' AND (r.gender_rank IS NOT NULL OR r.age_group_rank IS NOT NULL OR r.gun_start_time_snapshot IS NOT NULL
          OR r.chip_time_seconds IS NOT NULL OR r.gun_time_seconds IS NOT NULL OR r.chip_time_ms IS NOT NULL OR r.gun_time_ms IS NOT NULL
          OR NOT EXISTS (SELECT 1 FROM registration_orders o JOIN start_waves w ON w.id=o.wave_id WHERE o.id=e.registration_id AND w.id=r.wave_id_snapshot AND w.distance_id=NEW.distance_id AND w.status='CANCELED' AND w.gun_start_time IS NULL)))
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

-- Reclassify only current, editable, automatically proposed results. Published
-- history and explicit reviewer decisions remain available for audited corrections.
WITH pending AS (
  SELECT a.id,w.id AS wave_id,
    EXISTS (SELECT 1 FROM raw_chip_reads rr JOIN checkpoints cp ON cp.id=rr.checkpoint_id
            WHERE rr.chip_id=ca.chip_id AND cp.distance_id=d.id)
    OR EXISTS (SELECT 1 FROM checkpoint_scans sc JOIN checkpoints cp ON cp.id=sc.checkpoint_id
               WHERE sc.chip_id=ca.chip_id AND cp.distance_id=d.id) AS has_evidence
  FROM athlete_results a JOIN leaderboard_entries e ON e.athlete_result_id=a.id
  JOIN leaderboard_versions v ON v.id=e.leaderboard_version_id
  JOIN race_distances d ON d.current_leaderboard_version_id=v.id
  JOIN registration_orders o ON o.id=e.registration_id JOIN start_waves w ON w.id=o.wave_id
  LEFT JOIN chip_assignments ca ON ca.registration_id=o.id
  WHERE v.status IN ('PROVISIONAL','VERIFIED') AND a.competition_status='DNS_PROPOSED'
    AND w.status='CANCELED' AND w.gun_start_time IS NULL AND a.status_confirmed_by_id IS NULL
    AND (a.timing_evidence->>'isManualDecisionLocked') IS DISTINCT FROM 'true'
)
UPDATE athlete_results a
SET competition_status=CASE WHEN p.has_evidence THEN 'NEEDS_VERIFICATION'::"CompetitionStatus" ELSE 'WAVE_CANCELED' END,
    wave_id_snapshot=p.wave_id, gun_start_time_snapshot=NULL,
    chip_time_ms=NULL, chip_time_seconds=NULL, gun_time_ms=NULL, gun_time_seconds=NULL,
    gender_rank=NULL, age_group_rank=NULL,
    timing_evidence=jsonb_set(coalesce(a.timing_evidence,'{}'::jsonb),'{flags}',
      CASE WHEN p.has_evidence THEN '["CANCELED_WAVE_HAS_EVIDENCE"]'::jsonb ELSE '[]'::jsonb END)
FROM pending p WHERE p.id=a.id;

UPDATE athlete_results a SET competition_status=CASE WHEN EXISTS (
  SELECT 1 FROM checkpoints cp WHERE cp.distance_id=d.id AND cp.checkpoint_type='FINISH'
    AND (a.timing_evidence->'passages') @> jsonb_build_array(jsonb_build_object('checkpointId',cp.id))
) THEN 'NEEDS_VERIFICATION'::"CompetitionStatus" ELSE 'STARTED' END
FROM leaderboard_entries e JOIN race_distances d ON d.current_leaderboard_version_id=e.leaderboard_version_id
JOIN leaderboard_versions v ON v.id=e.leaderboard_version_id
WHERE a.id=e.athlete_result_id AND v.status IN ('PROVISIONAL','VERIFIED')
  AND d.timing_closed_at IS NULL AND a.competition_status='DNF_PROPOSED'
  AND a.timing_evidence->'flags'='["COT_EXCEEDED"]'::jsonb AND a.status_confirmed_by_id IS NULL
  AND (a.timing_evidence->>'isManualDecisionLocked') IS DISTINCT FROM 'true'
  AND EXISTS(SELECT 1 FROM checkpoints cp WHERE cp.distance_id=d.id AND cp.checkpoint_type='START'
    AND (a.timing_evidence->'passages') @> jsonb_build_array(jsonb_build_object('checkpointId',cp.id)));
