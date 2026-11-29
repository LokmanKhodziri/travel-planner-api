-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('ACTIVITY_RECOMMENDATIONS');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "EnrichmentJob" (
    "id" TEXT NOT NULL,
    "type" "JobType" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "userId" TEXT NOT NULL,
    "tripId" TEXT,
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updateAt" TIMESTAMP(3),

    CONSTRAINT "EnrichmentJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EnrichmentJob_status_runAt_idx" ON "EnrichmentJob"("status", "runAt");

-- CreateIndex
CREATE INDEX "EnrichmentJob_userId_createAt_idx" ON "EnrichmentJob"("userId", "createAt");

-- CreateIndex
CREATE INDEX "EnrichmentJob_tripId_idx" ON "EnrichmentJob"("tripId");

-- CreateIndex
CREATE INDEX "EnrichmentJob_finishedAt_idx" ON "EnrichmentJob"("finishedAt");
