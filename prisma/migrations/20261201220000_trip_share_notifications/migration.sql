-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'TRIP_SHARED';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "tripId" TEXT;

-- CreateIndex
CREATE INDEX "Notification_tripId_idx" ON "Notification"("tripId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_actorId_type_tripId_key" ON "Notification"("userId", "actorId", "type", "tripId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
