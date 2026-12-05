-- Existing events require the organizer's explicit opt-in before live tracking is public.
ALTER TABLE races ADD COLUMN live_tracking_enabled BOOLEAN NOT NULL DEFAULT false;
