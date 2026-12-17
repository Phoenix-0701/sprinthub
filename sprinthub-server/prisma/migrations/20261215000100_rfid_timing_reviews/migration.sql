-- A measurement belongs to the assigned decoder or the conservative aggregate for a gate.
CREATE TABLE "station_clock_samples" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "checkpoint_id" TEXT NOT NULL REFERENCES "checkpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "reader_id" TEXT NOT NULL,
  "source_box" TEXT,
  "observed_at" TIMESTAMP(3) NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL,
  "offset_ms" DOUBLE PRECISION NOT NULL,
  "uncertainty_ms" DOUBLE PRECISION NOT NULL CHECK ("uncertainty_ms" >= 0),
  "review_from" TIMESTAMP(3),
  "review_until" TIMESTAMP(3),
  CHECK ("review_until" IS NULL OR ("review_from" IS NOT NULL AND "review_until" >= "review_from"))
);
CREATE INDEX "station_clock_samples_checkpoint_id_reader_id_observed_at_idx"
  ON "station_clock_samples" ("checkpoint_id","reader_id","observed_at");
CREATE INDEX "station_clock_samples_checkpoint_id_reader_id_review_until_idx"
  ON "station_clock_samples" ("checkpoint_id","reader_id","review_until");
ALTER TABLE "checkpoint_scans" ADD COLUMN "rfid_review" TEXT
  CHECK ("rfid_review" IN ('SHARED_GATE_CONFLICT','DECODER_CLOCK_DRIFT'));
