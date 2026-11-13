BEGIN;
-- Fix invalid NEW/OLD field access and check both ends of moved child links.

CREATE OR REPLACE FUNCTION enforce_race_staff_total_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; checked_id text;
BEGIN
  IF TG_TABLE_NAME = 'race_staff' THEN
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  END IF;
  FOREACH checked_id IN ARRAY ARRAY[old_id, new_id] LOOP
    IF checked_id IS NULL THEN CONTINUE; END IF;
    PERFORM 1 FROM "race_staff" WHERE "id" = checked_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "technical_specialists" WHERE "id" = checked_id) AND NOT EXISTS (SELECT 1 FROM "field_staff" WHERE "id" = checked_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'race_staff: required child/link is missing';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER trg_total_race_staff_on_parent ON "race_staff";
CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_parent AFTER INSERT OR UPDATE OR DELETE ON "race_staff" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();
DROP TRIGGER trg_total_race_staff_on_ts_delete ON "technical_specialists";
CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_ts_delete AFTER INSERT OR UPDATE OR DELETE ON "technical_specialists" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();
DROP TRIGGER trg_total_race_staff_on_fs_delete ON "field_staff";
CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_fs_delete AFTER INSERT OR UPDATE OR DELETE ON "field_staff" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();

CREATE OR REPLACE FUNCTION enforce_payment_total_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; checked_id text;
BEGIN
  IF TG_TABLE_NAME = 'payment_transactions' THEN
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'transaction_id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'transaction_id'; END IF;
  END IF;
  FOREACH checked_id IN ARRAY ARRAY[old_id, new_id] LOOP
    IF checked_id IS NULL THEN CONTINUE; END IF;
    PERFORM 1 FROM "payment_transactions" WHERE "id" = checked_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "online_payments" WHERE "transaction_id" = checked_id) AND NOT EXISTS (SELECT 1 FROM "manual_bank_transfers" WHERE "transaction_id" = checked_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'payment_transactions: required child/link is missing';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER trg_total_payment_on_parent ON "payment_transactions";
CREATE CONSTRAINT TRIGGER trg_total_payment_on_parent AFTER INSERT OR UPDATE OR DELETE ON "payment_transactions" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();
DROP TRIGGER trg_total_payment_on_online_delete ON "online_payments";
CREATE CONSTRAINT TRIGGER trg_total_payment_on_online_delete AFTER INSERT OR UPDATE OR DELETE ON "online_payments" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();
DROP TRIGGER trg_total_payment_on_manual_delete ON "manual_bank_transfers";
CREATE CONSTRAINT TRIGGER trg_total_payment_on_manual_delete AFTER INSERT OR UPDATE OR DELETE ON "manual_bank_transfers" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();

CREATE OR REPLACE FUNCTION enforce_registration_order_total_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; checked_id text;
BEGIN
  IF TG_TABLE_NAME = 'registration_orders' THEN
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'registration_id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'registration_id'; END IF;
  END IF;
  FOREACH checked_id IN ARRAY ARRAY[old_id, new_id] LOOP
    IF checked_id IS NULL THEN CONTINUE; END IF;
    PERFORM 1 FROM "registration_orders" WHERE "id" = checked_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "registration_entries" WHERE "registration_id" = checked_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'registration_orders: required child/link is missing';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER trg_total_reg_order_on_parent ON "registration_orders";
CREATE CONSTRAINT TRIGGER trg_total_reg_order_on_parent AFTER INSERT OR UPDATE OR DELETE ON "registration_orders" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_registration_order_total_participation();
DROP TRIGGER trg_total_reg_order_on_entry_delete ON "registration_entries";
CREATE CONSTRAINT TRIGGER trg_total_reg_order_on_entry_delete AFTER INSERT OR UPDATE OR DELETE ON "registration_entries" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_registration_order_total_participation();

CREATE OR REPLACE FUNCTION enforce_athlete_result_total_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; checked_id text;
BEGIN
  IF TG_TABLE_NAME = 'athlete_results' THEN
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'athlete_result_id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'athlete_result_id'; END IF;
  END IF;
  FOREACH checked_id IN ARRAY ARRAY[old_id, new_id] LOOP
    IF checked_id IS NULL THEN CONTINUE; END IF;
    PERFORM 1 FROM "athlete_results" WHERE "id" = checked_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "leaderboard_entries" WHERE "athlete_result_id" = checked_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'athlete_results: required child/link is missing';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER trg_total_athlete_result_on_parent ON "athlete_results";
CREATE CONSTRAINT TRIGGER trg_total_athlete_result_on_parent AFTER INSERT OR UPDATE OR DELETE ON "athlete_results" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_athlete_result_total_participation();
DROP TRIGGER trg_total_athlete_result_on_entry_delete ON "leaderboard_entries";
CREATE CONSTRAINT TRIGGER trg_total_athlete_result_on_entry_delete AFTER INSERT OR UPDATE OR DELETE ON "leaderboard_entries" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_athlete_result_total_participation();

CREATE OR REPLACE FUNCTION enforce_complaint_order_total_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; checked_id text;
BEGIN
  IF TG_TABLE_NAME = 'complaint_orders' THEN
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'id'; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := to_jsonb(OLD)->>'complaint_id'; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := to_jsonb(NEW)->>'complaint_id'; END IF;
  END IF;
  FOREACH checked_id IN ARRAY ARRAY[old_id, new_id] LOOP
    IF checked_id IS NULL THEN CONTINUE; END IF;
    PERFORM 1 FROM "complaint_orders" WHERE "id" = checked_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "complaint_resolutions" WHERE "complaint_id" = checked_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'complaint_orders: required child/link is missing';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER trg_total_complaint_order_on_parent ON "complaint_orders";
CREATE CONSTRAINT TRIGGER trg_total_complaint_order_on_parent AFTER INSERT OR UPDATE OR DELETE ON "complaint_orders" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_complaint_order_total_participation();
DROP TRIGGER trg_total_complaint_order_on_res_delete ON "complaint_resolutions";
CREATE CONSTRAINT TRIGGER trg_total_complaint_order_on_res_delete AFTER INSERT OR UPDATE OR DELETE ON "complaint_resolutions" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_complaint_order_total_participation();
COMMIT;
