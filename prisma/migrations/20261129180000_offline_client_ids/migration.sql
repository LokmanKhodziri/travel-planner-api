-- AlterTable
ALTER TABLE "ItineraryActivity" ADD COLUMN "clientId" TEXT;

-- AlterTable
ALTER TABLE "TripExpense" ADD COLUMN "clientId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ItineraryActivity_clientId_key" ON "ItineraryActivity"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "TripExpense_clientId_key" ON "TripExpense"("clientId");
