ALTER TABLE races ADD COLUMN rules_url TEXT, ADD COLUMN rules_version TEXT, ADD COLUMN registration_opens_at TIMESTAMP(3), ADD COLUMN expected_participants INTEGER, ADD COLUMN contact_info TEXT,
ADD CONSTRAINT race_registration_window CHECK (registration_opens_at IS NULL OR (registration_opens_at < registration_deadline AND registration_deadline < event_date)),
ADD CONSTRAINT race_expected_positive CHECK (expected_participants > 0);
ALTER TABLE approval_dossiers ADD COLUMN word_content BYTEA, ADD COLUMN proof_content BYTEA, ADD COLUMN proof_type TEXT;
CREATE TABLE race_notifications (
 id TEXT PRIMARY KEY, race_id TEXT NOT NULL REFERENCES races(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 message TEXT NOT NULL, created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TIMESTAMP(3),
 UNIQUE(race_id,user_id)
);
