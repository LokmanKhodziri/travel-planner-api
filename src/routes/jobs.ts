import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

router.use(requireAuth);

// GET /api/jobs/:jobId – poll a background job owned by the current user
router.get("/:jobId", async (req: AuthRequest, res) => {
  try {
    const job = await prisma.enrichmentJob.findUnique({
      where: { id: req.params.jobId as string },
    });

    if (!job || (job.userId !== req.user!.id && req.user!.role !== "ADMIN")) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.json({
      id: job.id,
      type: job.type,
      status: job.status,
      result: job.result,
      error: job.error,
      attempts: job.attempts,
      createAt: job.createAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load job" });
  }
});

export default router;
