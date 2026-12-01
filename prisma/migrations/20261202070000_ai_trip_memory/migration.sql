-- Destination timezone for local-time scheduling and display.
ALTER TABLE "Trip" ADD COLUMN "timeZone" TEXT;

-- Durable AI preferences and recent adjustments for this trip.
ALTER TABLE "Trip" ADD COLUMN "aiMemory" JSONB;
