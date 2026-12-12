-- NULL keeps existing checkpoints on their original heartbeat contract.
ALTER TABLE "checkpoints" ADD COLUMN "bridge_reader_id" TEXT;
ALTER TABLE "station_heartbeats"
  ADD COLUMN "decoder_observation" JSONB,
  ADD COLUMN "reconciled_for_close_at" TIMESTAMP(3);
