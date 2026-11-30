-- CreateEnum
CREATE TYPE "TripVisibility" AS ENUM ('PRIVATE', 'FOLLOWERS');

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "visibility" "TripVisibility" NOT NULL DEFAULT 'PRIVATE';
