BEGIN;
ALTER TABLE registration_orders ADD COLUMN accepted_rules_version text, ADD COLUMN submitted_by_user_id text REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE manual_bank_transfers ADD COLUMN receipt_content bytea, ADD COLUMN receipt_mime text, ADD COLUMN transfer_note text;
CREATE TABLE race_group_representatives (race_id text NOT NULL REFERENCES races(id) ON DELETE CASCADE ON UPDATE CASCADE, user_id text NOT NULL REFERENCES runners(id) ON DELETE CASCADE ON UPDATE CASCADE, PRIMARY KEY(race_id,user_id));
COMMIT;
