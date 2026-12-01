-- AlterTable
ALTER TABLE "TripComment" ADD COLUMN     "parentId" TEXT;

-- CreateIndex
CREATE INDEX "TripComment_parentId_idx" ON "TripComment"("parentId");

-- AddForeignKey
ALTER TABLE "TripComment" ADD CONSTRAINT "TripComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "TripComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
