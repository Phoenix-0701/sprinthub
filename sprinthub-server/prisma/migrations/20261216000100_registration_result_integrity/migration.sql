-- The receipt holding a seat is not necessarily the attempt that settles it.
ALTER TABLE registration_orders ADD COLUMN manual_hold_transaction_id TEXT;
CREATE UNIQUE INDEX registration_orders_manual_hold_transaction_id_key
  ON registration_orders(manual_hold_transaction_id);
ALTER TABLE registration_orders ADD CONSTRAINT registration_orders_manual_hold_transaction_id_fkey
  FOREIGN KEY (manual_hold_transaction_id) REFERENCES manual_bank_transfers(transaction_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Do not guess when a legacy order has multiple pending receipts.
WITH receipts AS (
  SELECT p.registration_id, min(p.id) AS id
  FROM payment_transactions p JOIN manual_bank_transfers m ON m.transaction_id=p.id
  WHERE p.status='PAYMENT_PENDING' AND m.reconciled_at IS NULL
  GROUP BY p.registration_id HAVING count(*)=1
)
UPDATE registration_orders o SET manual_hold_transaction_id=r.id
FROM receipts r WHERE o.id=r.registration_id AND o.reservation_status='CONFIRMED'
  AND o.payment_status='PAYMENT_PENDING' AND o.settled_payment_transaction_id IS NULL;

CREATE FUNCTION check_manual_hold() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reservation_status <> 'CONFIRMED' OR NEW.payment_status <> 'PAYMENT_PENDING'
     OR NEW.settled_payment_transaction_id IS NOT NULL THEN
    NEW.manual_hold_transaction_id := NULL;
  ELSIF NEW.manual_hold_transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM payment_transactions p JOIN manual_bank_transfers m ON m.transaction_id=p.id
    WHERE p.id=NEW.manual_hold_transaction_id AND p.registration_id=NEW.id
      AND p.status='PAYMENT_PENDING' AND m.reconciled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Receipt must be pending on this registration';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_manual_hold BEFORE INSERT OR UPDATE OF
  manual_hold_transaction_id,reservation_status,payment_status,settled_payment_transaction_id
  ON registration_orders FOR EACH ROW EXECUTE FUNCTION check_manual_hold();

-- An unversioned legacy proposal must be reviewed before it can be applied.
ALTER TABLE complaint_orders ADD COLUMN reviewed_version INTEGER
  CHECK (reviewed_version IS NULL OR reviewed_version > 0);

CREATE FUNCTION protect_used_age_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.min_age,NEW.max_age,NEW.gender_category,NEW.distance_id)
    IS DISTINCT FROM ROW(OLD.min_age,OLD.max_age,OLD.gender_category,OLD.distance_id)
    AND (EXISTS (SELECT 1 FROM registration_orders WHERE age_group_id_snapshot=OLD.id)
      OR EXISTS (SELECT 1 FROM athlete_results WHERE age_group_id_snapshot=OLD.id))
  THEN
    RAISE EXCEPTION 'Cannot redefine an age group with snapshots';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_used_age_group BEFORE UPDATE OF min_age,max_age,gender_category,distance_id
  ON age_groups FOR EACH ROW EXECUTE FUNCTION protect_used_age_group();

-- Reject new mismatched bounds without rewriting earlier results or label history.
CREATE FUNCTION check_classification_bounds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.snapshot_state='CAPTURED' AND NOT EXISTS (
    SELECT 1 FROM age_groups g WHERE g.id=NEW.age_group_id_snapshot
      AND g.min_age=NEW.age_group_min_snapshot AND g.max_age=NEW.age_group_max_snapshot
    FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Classification bounds do not match age group';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_order_bounds AFTER INSERT OR UPDATE OF age_group_id_snapshot,age_group_min_snapshot,age_group_max_snapshot
  ON registration_orders FOR EACH ROW EXECUTE FUNCTION check_classification_bounds();
CREATE TRIGGER check_result_bounds AFTER INSERT OR UPDATE OF age_group_id_snapshot,age_group_min_snapshot,age_group_max_snapshot
  ON athlete_results FOR EACH ROW EXECUTE FUNCTION check_classification_bounds();
