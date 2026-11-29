import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { getTripForRole, READ_ROLES } from "../lib/trip-access.js";
import {
  enqueueRecommendationsSchema,
  parseBody,
} from "../lib/validation.js";
import { enqueueJob } from "../services/jobs.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

// POST /api/trips/:tripId/enrichment/recommendations
// Queues the slow provider fan-out and returns immediately.
router.post("/recommendations", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(enqueueRecommendationsSchema, req, res);
    if (!body) return;

    const trip = await getTripForRole(
      req.params.tripId as string,
      req.user!.id,
      READ_ROLES,
    );
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const job = await enqueueJob({
      type: "ACTIVITY_RECOMMENDATIONS",
      userId: req.user!.id,
      tripId: trip.id,
      payload: {
        radius: body.radius ?? 5000,
        excludeIds: body.exclude ?? [],
        extended: body.extended ?? false,
      },
    });

    res.status(202).json({
      jobId: job.id,
      status: job.status,
      pollUrl: `/api/jobs/${job.id}`,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to queue recommendations" });
  }
});

export default router;
