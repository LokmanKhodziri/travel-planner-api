-- AlterTable
ALTER TABLE "TripDateOption" ADD COLUMN "targetFare" DECIMAL(12,2),
ADD COLUMN "currency" TEXT,
ADD COLUMN "airline" TEXT,
ADD COLUMN "note" TEXT;
