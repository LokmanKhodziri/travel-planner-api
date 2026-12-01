-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notifyFollows" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notifyTripInvites" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notifyTripShares" BOOLEAN NOT NULL DEFAULT true;
