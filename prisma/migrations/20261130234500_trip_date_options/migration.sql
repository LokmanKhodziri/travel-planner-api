-- CreateTable
CREATE TABLE "TripDateOption" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "tripId" TEXT NOT NULL,
    "createAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripDateOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripDateOption_tripId_startDate_idx" ON "TripDateOption"("tripId", "startDate");

-- AddForeignKey
ALTER TABLE "TripDateOption" ADD CONSTRAINT "TripDateOption_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
