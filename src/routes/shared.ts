import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import {
  sharedSuggestionLimit,
  sharedTripLimit,
} from "../middleware/rate-limit.js";
import { createGuestSuggestionSchema, parseBody } from "../lib/validation.js";

const router = Router();

const suggestionSelect = {
  id: true,
  authorName: true,
  body: true,
  activityId: true,
  activityTitle: true,
  dayKey: true,
  status: true,
  createAt: true,
  resolvedAt: true,
} as const;

router.get("/trips/:token", sharedTripLimit, async (req, res) => {
  try {
    const token = req.params.token as string;
    if (!token || token.length < 20) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    const trip = await prisma.trip.findUnique({
      where: { shareToken: token },
      select: {
        id: true,
        title: true,
        description: true,
        imageUrl: true,
        imageCredit: true,
        imageCreditUrl: true,
        startDate: true,
        endDate: true,
        isDraft: true,
        destinationCity: true,
        timeZone: true,
        locations: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            locationTitle: true,
            latitude: true,
            longitude: true,
            order: true,
          },
        },
        activities: {
          orderBy: { startTime: "asc" },
          select: {
            id: true,
            title: true,
            description: true,
            address: true,
            latitude: true,
            longitude: true,
            startTime: true,
            endTime: true,
            order: true,
          },
        },
      },
    });

    if (!trip) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.json(trip);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load shared trip" });
  }
});

// GET /api/shared/trips/:token/suggestions – guest-visible suggestions
router.get("/trips/:token/suggestions", sharedTripLimit, async (req, res) => {
  try {
    const token = req.params.token as string;
    if (!token || token.length < 20) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    const trip = await prisma.trip.findUnique({
      where: { shareToken: token },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    const suggestions = await prisma.guestSuggestion.findMany({
      where: { tripId: trip.id },
      orderBy: [{ status: "asc" }, { createAt: "desc" }],
      select: suggestionSelect,
    });

    res.setHeader("Cache-Control", "no-store");
    res.json(suggestions);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load suggestions" });
  }
});

// POST /api/shared/trips/:token/suggestions – leave a guest suggestion
router.post("/trips/:token/suggestions", sharedSuggestionLimit, async (req, res) => {
  try {
    const token = req.params.token as string;
    if (!token || token.length < 20) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    const body = parseBody(createGuestSuggestionSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findUnique({
      where: { shareToken: token },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Shared trip not found" });
      return;
    }

    let activityId: string | null = null;
    let activityTitle: string | null = null;
    if (body.activityId) {
      const activity = await prisma.itineraryActivity.findFirst({
        where: { id: body.activityId, tripId: trip.id },
        select: { id: true, title: true },
      });
      if (!activity) {
        res.status(400).json({ error: "Activity not found on this trip" });
        return;
      }
      activityId = activity.id;
      activityTitle = activity.title;
    }

    const suggestion = await prisma.guestSuggestion.create({
      data: {
        tripId: trip.id,
        authorName: body.authorName,
        body: body.body,
        activityId,
        activityTitle,
        dayKey: body.dayKey ?? null,
      },
      select: suggestionSelect,
    });

    res.status(201).json(suggestion);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to save suggestion" });
  }
});

export default router;
