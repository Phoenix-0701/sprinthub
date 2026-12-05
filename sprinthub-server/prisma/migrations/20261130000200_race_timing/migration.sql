ALTER TABLE race_distances ADD COLUMN timing_closed_at TIMESTAMP(3);
ALTER TABLE raw_chip_reads ADD COLUMN seq_no INTEGER CHECK (seq_no >= 0);
CREATE TABLE station_credentials (
 checkpoint_id TEXT PRIMARY KEY REFERENCES checkpoints(id) ON DELETE CASCADE ON UPDATE CASCADE,
 key_hash VARCHAR(64) NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX station_credentials_key_hash_key ON station_credentials(key_hash);
CREATE TABLE station_heartbeats (
 checkpoint_id TEXT NOT NULL REFERENCES checkpoints(id) ON DELETE CASCADE ON UPDATE CASCADE,
 reader_id TEXT NOT NULL, client_sent_at TIMESTAMP(3) NOT NULL, received_at TIMESTAMP(3) NOT NULL, transmitted_at TIMESTAMP(3) NOT NULL,
 is_ready BOOLEAN NOT NULL, clock_offset_ms DOUBLE PRECISION, round_trip_delay_ms DOUBLE PRECISION,
 pending_buffer_count INTEGER NOT NULL, last_captured_seq INTEGER NOT NULL, last_acked_seq INTEGER NOT NULL,
 PRIMARY KEY(checkpoint_id,reader_id),
 CHECK(pending_buffer_count >= 0 AND last_acked_seq >= 0 AND last_captured_seq >= last_acked_seq)
);
