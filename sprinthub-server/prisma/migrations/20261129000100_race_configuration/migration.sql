BEGIN;
-- Match Prisma's unique index representation, maintaining the same uniqueness.
ALTER TABLE race_notifications DROP CONSTRAINT race_notifications_race_id_user_id_key;
CREATE UNIQUE INDEX race_notifications_race_id_user_id_key ON race_notifications (race_id,user_id);
ALTER TABLE race_distances ADD COLUMN bib_prefix text;
ALTER TABLE checkpoints ADD COLUMN latitude double precision CHECK (latitude BETWEEN -90 AND 90),
 ADD COLUMN longitude double precision CHECK (longitude BETWEEN -180 AND 180),
 ADD COLUMN debounce_window_seconds integer NOT NULL DEFAULT 10 CHECK (debounce_window_seconds >= 0);
COMMIT;
