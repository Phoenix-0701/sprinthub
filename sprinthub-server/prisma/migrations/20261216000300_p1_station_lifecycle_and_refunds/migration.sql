ALTER TABLE station_credentials ADD COLUMN revoked_at TIMESTAMP(3);
ALTER TABLE station_heartbeats ADD COLUMN retired_at TIMESTAMP(3);
ALTER TABLE station_credentials DROP CONSTRAINT station_credentials_checkpoint_id_fkey,
  ADD CONSTRAINT station_credentials_checkpoint_id_fkey FOREIGN KEY (checkpoint_id)
  REFERENCES checkpoints(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE station_heartbeats DROP CONSTRAINT station_heartbeats_checkpoint_id_fkey,
  ADD CONSTRAINT station_heartbeats_checkpoint_id_fkey FOREIGN KEY (checkpoint_id)
  REFERENCES checkpoints(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE station_clock_samples DROP CONSTRAINT station_clock_samples_checkpoint_id_fkey,
  ADD CONSTRAINT station_clock_samples_checkpoint_id_fkey FOREIGN KEY (checkpoint_id)
  REFERENCES checkpoints(id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve the previous protections for all captured transactions, including the new status.
CREATE OR REPLACE FUNCTION v3_guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_row registration_orders%ROWTYPE;
BEGIN
  SELECT * INTO order_row FROM registration_orders WHERE id=NEW.registration_id FOR UPDATE;
  IF order_row.snapshot_state='CAPTURED' AND (NEW.amount IS DISTINCT FROM order_row.amount_due OR NEW.currency <> order_row.currency) THEN RAISE EXCEPTION 'Attempt must use order price snapshot'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.transaction_time,NEW.hold_expires_at_snapshot) IS DISTINCT FROM ROW(OLD.transaction_time,OLD.hold_expires_at_snapshot) THEN RAISE EXCEPTION 'Original payment hold is immutable'; END IF;
    IF ROW(NEW.registration_id,NEW.amount,NEW.currency) IS DISTINCT FROM ROW(OLD.registration_id,OLD.amount,OLD.currency) THEN RAISE EXCEPTION 'Payment identity and amount are immutable'; END IF;
    IF OLD.status IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF','PAID_REFUND_REQUIRED') AND NEW.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF','PAID_REFUND_REQUIRED') THEN RAISE EXCEPTION 'Cannot discard a captured payment'; END IF;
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
  IF NOT FOUND OR payment.status NOT IN ('SUCCESS','PAID_OVER_CAPACITY','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF','PAID_REFUND_REQUIRED') OR payment.currency<>NEW.currency THEN RAISE EXCEPTION 'Refund requires a captured payment in the same currency'; END IF;
  SELECT coalesce(sum(amount),0) INTO reserved FROM payment_refunds WHERE transaction_id=NEW.transaction_id AND id<>NEW.id AND status IN ('REQUESTED','PROCESSING','SUCCEEDED');
  IF NEW.status IN ('REQUESTED','PROCESSING','SUCCEEDED') AND reserved+NEW.amount>payment.amount THEN RAISE EXCEPTION 'Refund total exceeds captured payment'; END IF;
  RETURN NEW;
END $$;
