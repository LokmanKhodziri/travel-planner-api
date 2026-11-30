import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import {
  EDIT_ROLES,
  READ_ROLES,
  tripMemberFilter,
} from "../lib/trip-access.js";
import { dateOptionSchema, parseBody } from "../lib/validation.js";

const router = Router({ mergeParams: true });

const MAX_DATE_OPTIONS = 10;

router.use(requireAuth);

async function findTrip(
  tripId: string,
  userId: string,
  role: "read" | "edit",
) {
  return prisma.trip.findFirst({
    where: {
      id: tripId,
      ...tripMemberFilter(userId, [
        ...(role === "edit" ? EDIT_ROLES : READ_ROLES),
      ]),
    },
    select: { id: true, isDraft: true },
  });
}

// GET /api/trips/:tripId/date-options
router.get("/", async (req: AuthRequest, res) => {
  try {
    const trip = await findTrip(req.params.tripId as string, req.user!.id, "read");
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const options = await prisma.tripDateOption.findMany({
      where: { tripId: trip.id },
      orderBy: { startDate: "asc" },
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(options);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load date options" });
  }
});

// POST /api/trips/:tripId/date-options
router.post("/", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(dateOptionSchema, req, res);
    if (!body) return;

    const trip = await findTrip(
      req.params.tripId as string,
      req.user!.id,
      "edit",
    );
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    if (!trip.isDraft) {
      res.status(400).json({ error: "Date options are for draft trips" });
      return;
    }

    const count = await prisma.tripDateOption.count({
      where: { tripId: trip.id },
    });
    if (count >= MAX_DATE_OPTIONS) {
      res.status(400).json({
        error: `You can keep up to ${MAX_DATE_OPTIONS} date options per trip.`,
      });
      return;
    }

    const option = await prisma.tripDateOption.create({
      data: {
        tripId: trip.id,
        label: body.label,
        startDate: body.startDate,
        endDate: body.endDate,
        targetFare: body.targetFare ?? null,
        currency: body.currency ?? null,
        airline: body.airline ?? null,
        note: body.note ?? null,
      },
    });
    res.status(201).json(option);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to save the date option" });
  }
});

// DELETE /api/trips/:tripId/date-options/:optionId
router.delete("/:optionId", async (req: AuthRequest, res) => {
  try {
    const trip = await findTrip(
      req.params.tripId as string,
      req.user!.id,
      "edit",
    );
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const result = await prisma.tripDateOption.deleteMany({
      where: { id: req.params.optionId, tripId: trip.id },
    });
    if (result.count === 0) {
      res.status(404).json({ error: "Date option not found" });
      return;
    }
    res.json({ removed: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to remove the date option" });
  }
});

export default router;
