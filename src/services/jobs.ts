import { Prisma, type EnrichmentJob, type JobType } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export type JobHandler = (job: EnrichmentJob) => Promise<unknown>;

const handlers = new Map<JobType, JobHandler>();

export function registerJobHandler(type: JobType, handler: JobHandler) {
  handlers.set(type, handler);
}

export interface EnqueueJobInput {
  type: JobType;
  userId: string;
  tripId?: string | null;
  payload: unknown;
  runAt?: Date;
  maxAttempts?: number;
}

export async function enqueueJob(input: EnqueueJobInput) {
  return prisma.enrichmentJob.create({
    data: {
      type: input.type,
      userId: input.userId,
      tripId: input.tripId ?? null,
      payload: input.payload as Prisma.InputJsonValue,
      runAt: input.runAt ?? new Date(),
      maxAttempts: input.maxAttempts ?? 3,
    },
  });
}

/** Exponential backoff after a failed attempt, capped at one minute. */
export function jobBackoffMs(attempts: number): number {
  const normalized = Math.max(1, Math.floor(attempts));
  return Math.min(60_000, 2_000 * 2 ** (normalized - 1));
}

async function claimJob(): Promise<EnrichmentJob | null> {
  const rows = await prisma.$queryRaw<EnrichmentJob[]>`
    WITH candidate AS (
      SELECT id
      FROM "EnrichmentJob"
      WHERE status = 'PENDING' AND "runAt" <= now()
      ORDER BY "runAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "EnrichmentJob" job
    SET status = 'RUNNING',
        "startedAt" = now(),
        attempts = job.attempts + 1
    FROM candidate
    WHERE job.id = candidate.id
    RETURNING job.*
  `;
  return rows[0] ?? null;
}

export async function processNextJob(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;

  const handler = handlers.get(job.type);
  try {
    if (!handler) {
      throw new Error(`No handler registered for job type ${job.type}`);
    }
    const result = await handler(job);
    await prisma.enrichmentJob.update({
      where: { id: job.id },
      data: {
        status: "SUCCEEDED",
        result:
          result === undefined
            ? Prisma.JsonNull
            : (result as Prisma.InputJsonValue),
        error: null,
        finishedAt: new Date(),
      },
    });
  } catch (e) {
    const message = (e as Error).message?.slice(0, 1000) ?? "Job failed";
    const exhausted = job.attempts >= job.maxAttempts;
    await prisma.enrichmentJob.update({
      where: { id: job.id },
      data: {
        status: exhausted ? "FAILED" : "PENDING",
        error: message,
        finishedAt: exhausted ? new Date() : null,
        ...(exhausted
          ? {}
          : { runAt: new Date(Date.now() + jobBackoffMs(job.attempts)) }),
      },
    });
    console.error(
      JSON.stringify({
        level: "error",
        message: "Background job failed",
        jobId: job.id,
        type: job.type,
        attempts: job.attempts,
        exhausted,
        error: message,
      }),
    );
  }

  return true;
}

let timer: ReturnType<typeof setInterval> | null = null;
let cleanupTimer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

const JOB_RETENTION_DAYS = 7;

async function cleanupOldJobs() {
  const cutoff = new Date(
    Date.now() - JOB_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const result = await prisma.enrichmentJob.deleteMany({
    where: {
      status: { in: ["SUCCEEDED", "FAILED"] },
      finishedAt: { lt: cutoff },
    },
  });
  if (result.count > 0) {
    console.log(
      JSON.stringify({
        level: "info",
        message: "Deleted old background jobs",
        count: result.count,
      }),
    );
  }
}

export function startJobWorker() {
  if (timer || process.env.JOB_WORKER_ENABLED === "false") return;

  const configured = Number(process.env.JOB_POLL_INTERVAL_MS ?? 1500);
  const intervalMs = Number.isFinite(configured)
    ? Math.max(500, configured)
    : 1500;

  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      // Drain a small burst, then let the next tick pick up new work.
      for (let i = 0; i < 3; i += 1) {
        const processed = await processNextJob();
        if (!processed) break;
      }
    } catch (e) {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Background job worker error",
          error: (e as Error).message,
        }),
      );
    } finally {
      ticking = false;
    }
  };

  timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  void tick();

  cleanupTimer = setInterval(
    () => void cleanupOldJobs().catch(() => undefined),
    6 * 60 * 60 * 1000,
  );
  cleanupTimer.unref?.();
  void cleanupOldJobs().catch(() => undefined);

  console.log(
    JSON.stringify({
      level: "info",
      message: "Background job worker started",
      intervalMs,
    }),
  );
}

export function stopJobWorker() {
  if (timer) clearInterval(timer);
  if (cleanupTimer) clearInterval(cleanupTimer);
  timer = null;
  cleanupTimer = null;
}
