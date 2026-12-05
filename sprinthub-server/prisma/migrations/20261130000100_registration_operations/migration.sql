ALTER TYPE "RfidChipStatus" ADD VALUE 'REPLACED';
ALTER TABLE race_distances ADD COLUMN bib_start INTEGER NOT NULL DEFAULT 1, ADD COLUMN bib_end INTEGER NOT NULL DEFAULT 99999, ADD CONSTRAINT bib_range CHECK (bib_start >= 1 AND bib_end >= bib_start);
ALTER TABLE registration_orders DROP CONSTRAINT registration_orders_kit_issued_by_staff_id_fkey, ADD CONSTRAINT registration_orders_kit_issued_by_staff_id_fkey FOREIGN KEY (kit_issued_by_staff_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE chip_assignments DROP CONSTRAINT chip_assignments_assigned_by_staff_id_fkey, ADD CONSTRAINT chip_assignments_assigned_by_staff_id_fkey FOREIGN KEY (assigned_by_staff_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE race_notifications ADD COLUMN event_key TEXT NOT NULL DEFAULT 'CANCEL';
DROP INDEX race_notifications_race_id_user_id_key;
CREATE UNIQUE INDEX race_notifications_race_id_user_id_event_key_key ON race_notifications(race_id,user_id,event_key);
