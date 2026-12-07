import { Router } from "express";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { geocodeAddress } from "../services/geocode.js";
import { ensureTripLocation, syncTripLocationsFromActivities } from "../lib/trip-utils.js";
import {
  createTripCopy,
  duplicateTripInclude,
} from "../lib/duplicate-trip.js";
import {
  commentSelect,
  notifyCommentRecipient,
  notifyTripOwner,
  serializeComment,
} from "../lib/trip-comments.js";
import { recordTripEvent } from "../lib/trip-events.js";
import { buildTripCalendar } from "../lib/ics.js";
import { deleteStoredObjects } from "../services/object-storage.js";
import {
  commentLimit,
  demoTripLimit,
  duplicateTripLimit,
} from "../middleware/rate-limit.js";
import {
  EDIT_ROLES,
  MANAGE_ROLES,
  READ_ROLES,
  tripMemberFilter,
} from "../lib/trip-access.js";
import {
  addLocationSchema,
  createTripCommentSchema,
  createTripSchema,
  duplicateTripSchema,
  parseBody,
  setTripDatesSchema,
  travelersSchema,
  updateGuestSuggestionSchema,
  updateTripSchema,
  updateTripVisibilitySchema,
} from "../lib/validation.js";

const router = Router();

router.use(requireAuth);

// GET /api/trips – list trips for current user
router.get("/", async (req: AuthRequest, res) => {
  try {
    const trips = await prisma.trip.findMany({
      where: tripMemberFilter(req.user!.id),
      include: {
        members: {
          where: { userId: req.user!.id },
          select: { role: true },
        },
      },
      orderBy: { startDate: "desc" },
    });
    res.json(
      trips.map(({ members, ...trip }) => ({
        ...trip,
        role: members[0]?.role ?? null,
      })),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch trips" });
  }
});

// GET /api/trips/:id/share – current share status (owner/admin)
router.get("/:id/share", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, ["OWNER"])),
      },
      select: { shareToken: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    res.json({ enabled: Boolean(trip.shareToken), token: trip.shareToken });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load share status" });
  }
});

// POST /api/trips/:id/share – enable sharing and return the link token
router.post("/:id/share", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, ["OWNER"])),
      },
      select: { id: true, shareToken: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const token = trip.shareToken ?? randomBytes(24).toString("base64url");
    if (!trip.shareToken) {
      await prisma.trip.update({
        where: { id: trip.id },
        data: { shareToken: token },
      });
    }

    res.json({ enabled: true, token });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to enable sharing" });
  }
});

// DELETE /api/trips/:id/share – revoke the link
router.delete("/:id/share", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, ["OWNER"])),
      },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    await prisma.trip.update({
      where: { id: trip.id },
      data: { shareToken: null },
    });
    res.json({ enabled: false, token: null });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to revoke sharing" });
  }
});

// GET /api/trips/:id/suggestions – owner/admin suggestion inbox
router.get("/:id/suggestions", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
      },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const suggestions = await prisma.guestSuggestion.findMany({
      where: { tripId: trip.id },
      orderBy: [{ status: "asc" }, { createAt: "desc" }],
    });

    res.setHeader("Cache-Control", "no-store");
    res.json(suggestions);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load suggestions" });
  }
});

// PATCH /api/trips/:id/suggestions/:suggestionId – resolve or reopen
router.patch(
  "/:id/suggestions/:suggestionId",
  async (req: AuthRequest, res) => {
    try {
      const body = parseBody(updateGuestSuggestionSchema, req, res);
      if (!body) return;

      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.id as string,
          ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
        },
        select: { id: true },
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      const existing = await prisma.guestSuggestion.findFirst({
        where: {
          id: req.params.suggestionId as string,
          tripId: trip.id,
        },
        select: { id: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Suggestion not found" });
        return;
      }

      const updated = await prisma.guestSuggestion.update({
        where: { id: existing.id },
        data: {
          status: body.status,
          resolvedAt: body.status === "RESOLVED" ? new Date() : null,
        },
      });
      res.json(updated);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to update suggestion" });
    }
  },
);

// DELETE /api/trips/:id/suggestions/:suggestionId – remove a suggestion
router.delete(
  "/:id/suggestions/:suggestionId",
  async (req: AuthRequest, res) => {
    try {
      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.id as string,
          ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
        },
        select: { id: true },
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      const result = await prisma.guestSuggestion.deleteMany({
        where: {
          id: req.params.suggestionId as string,
          tripId: trip.id,
        },
      });
      if (result.count === 0) {
        res.status(404).json({ error: "Suggestion not found" });
        return;
      }

      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to delete suggestion" });
    }
  },
);

// PUT /api/trips/:id/travelers – update the people sharing trip costs
router.put("/:id/travelers", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(travelersSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
      },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const updated = await prisma.trip.update({
      where: { id: trip.id },
      data: { travelers: body.travelers },
      select: { travelers: true },
    });
    res.json(updated);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update travelers" });
  }
});

// POST /api/trips/:id/duplicate – copy a trip you can see into your account
router.post("/:id/duplicate", duplicateTripLimit, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(duplicateTripSchema, req, res);
    if (!body) return;

    const source = await prisma.trip.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      include: duplicateTripInclude,
    });
    if (!source) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const startDate = body.startDate ?? source.startDate;
    const endDate = body.endDate ?? source.endDate;
    if (endDate < startDate) {
      res.status(400).json({ error: "End date cannot be before the start date" });
      return;
    }

    const duplicate = await createTripCopy(source, req.user!.id, {
      title: body.title,
      startDate,
      endDate,
    });
    res.status(201).json(duplicate);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to duplicate the trip" });
  }
});

// GET /api/trips/:id/calendar.ics – download the trip as a calendar file
router.get("/:id/calendar.ics", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      include: {
        activities: { orderBy: { startTime: "asc" } },
      },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    if (trip.isDraft) {
      res.status(400).json({
        error: "Set the trip dates before exporting a calendar",
      });
      return;
    }

    const slug =
      trip.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "trip";

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="musafir-${slug}.ics"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.send(buildTripCalendar(trip, trip.activities));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to build the calendar" });
  }
});

// GET /api/trips/:id/shell – small trip payload for the first paint
router.get("/:id/shell", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.id as string;
    const [trip, membership, locations, activities, dateOptions, expenseCount, suggestionCount] =
      await Promise.all([
        prisma.trip.findFirst({
          where: {
            id: tripId,
            ...(req.user!.role === "ADMIN"
              ? {}
              : tripMemberFilter(req.user!.id, [...READ_ROLES])),
          },
        }),
        prisma.tripMember.findUnique({
          where: {
            tripId_userId: { tripId, userId: req.user!.id },
          },
          select: { role: true },
        }),
        prisma.location.findMany({
          where: { tripId },
          orderBy: { order: "asc" },
        }),
        prisma.itineraryActivity.findMany({
          where: { tripId },
          orderBy: { startTime: "asc" },
        }),
        prisma.tripDateOption.findMany({
          where: { tripId },
          orderBy: { startDate: "asc" },
        }),
        prisma.tripExpense.count({ where: { tripId } }),
        prisma.guestSuggestion.count({ where: { tripId } }),
      ]);

    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const { shareToken, ...rest } = trip;
    const role =
      req.user!.role === "ADMIN" ? "OWNER" : (membership?.role ?? null);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ...rest,
      role,
      ...(role === "OWNER" ? { shareToken } : {}),
      locations,
      activities,
      dateOptions,
      counts: {
        activities: activities.length,
        expenses: expenseCount,
        suggestions: suggestionCount,
      },
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch trip" });
  }
});

// GET /api/trips/:id – single trip with locations
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      include: {
        locations: { orderBy: { order: "asc" } },
        activities: { orderBy: { startTime: "asc" } },
        members: {
          where: { userId: req.user!.id },
          select: { role: true },
        },
      },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    const { members, shareToken, ...rest } = trip;
    const role =
      req.user!.role === "ADMIN" ? "OWNER" : (members[0]?.role ?? null);
    res.json({
      ...rest,
      role,
      ...(role === "OWNER" ? { shareToken } : {}),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch trip" });
  }
});

// POST /api/trips – create trip
router.post("/", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(createTripSchema, req, res);
    if (!body) return;

    const isDraft = body.isDraft === true;
    const now = new Date();
    const draftStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30),
    );
    const draftDays = body.draftDays ?? 3;
    const startDate = isDraft ? draftStart : body.startDate!;
    const endDate = isDraft
      ? new Date(draftStart.getTime() + (draftDays - 1) * 86_400_000)
      : body.endDate!;

    const trip = await prisma.trip.create({
      data: {
        title: body.title,
        description: body.description,
        imageUrl: body.imageUrl ?? null,
        imageCredit: body.imageCredit ?? null,
        imageCreditUrl: body.imageCreditUrl ?? null,
        localCurrency: body.localCurrency ?? null,
        startDate,
        endDate,
        isDraft,
        userId: req.user!.id,
        members: { create: { userId: req.user!.id, role: "OWNER" } },
      },
    });
    res.status(201).json(trip);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to create trip" });
  }
});


// POST /api/trips/demo – a ready-made trip for first-run onboarding
router.post("/demo", demoTripLimit, async (req: AuthRequest, res) => {
  try {
    const now = new Date();
    const startDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30),
    );
    const day = (offset: number, hours: number, minutes = 0) =>
      new Date(
        startDate.getTime() +
          offset * 86_400_000 +
          hours * 3_600_000 +
          minutes * 60_000,
      );

    const locations = [
      {
        locationTitle: "Dotonbori",
        latitude: 34.6687,
        longitude: 135.5013,
        order: 0,
      },
      {
        locationTitle: "Umeda Sky Building",
        latitude: 34.7055,
        longitude: 135.4902,
        order: 1,
      },
      {
        locationTitle: "Nara Park",
        latitude: 34.6851,
        longitude: 135.843,
        order: 2,
      },
      {
        locationTitle: "Fushimi Inari Taisha",
        latitude: 34.9671,
        longitude: 135.7727,
        order: 3,
      },
      {
        locationTitle: "Kiyomizu-dera",
        latitude: 34.9949,
        longitude: 135.785,
        order: 4,
      },
    ];

    const activities = [
      {
        title: "Arrive in Osaka and check in",
        description: "Drop the bags and take an easy first walk around Dotonbori.",
        address: "Dotonbori, Osaka",
        latitude: 34.6687,
        longitude: 135.5013,
        startTime: day(0, 9),
        endTime: day(0, 10, 30),
        order: 0,
      },
      {
        title: "Dotonbori street food",
        description: "Takoyaki, okonomiyaki and a slow walk along the canal.",
        address: "Dotonbori, Osaka",
        latitude: 34.6687,
        longitude: 135.5013,
        startTime: day(0, 12, 30),
        endTime: day(0, 14),
        order: 1,
      },
      {
        title: "Umeda Sky Building at sunset",
        description: "Ride up for the floating garden observatory and city views.",
        address: "Umeda Sky Building, Osaka",
        latitude: 34.7055,
        longitude: 135.4902,
        startTime: day(0, 17, 30),
        endTime: day(0, 19),
        order: 2,
      },
      {
        title: "Train to Nara",
        description: "A quick ride into the deer park and old capital.",
        address: "Nara Park, Nara",
        latitude: 34.6851,
        longitude: 135.843,
        startTime: day(1, 8),
        endTime: day(1, 9, 30),
        order: 3,
      },
      {
        title: "Nara Park and the deer",
        description: "Feed the deer and walk toward Todai-ji.",
        address: "Nara Park, Nara",
        latitude: 34.6851,
        longitude: 135.843,
        startTime: day(1, 10),
        endTime: day(1, 12),
        order: 4,
      },
      {
        title: "Todai-ji Temple",
        description: "The Great Buddha and the enormous wooden hall.",
        address: "Todai-ji, Nara",
        latitude: 34.689,
        longitude: 135.8398,
        startTime: day(1, 14),
        endTime: day(1, 15, 30),
        order: 5,
      },
      {
        title: "Fushimi Inari before the crowds",
        description: "Walk the torii gates early and take the quiet side paths.",
        address: "Fushimi Inari Taisha, Kyoto",
        latitude: 34.9671,
        longitude: 135.7727,
        startTime: day(2, 8, 30),
        endTime: day(2, 10, 30),
        order: 6,
      },
      {
        title: "Kiyomizu-dera and the old lanes",
        description: "Temple views, then the sloping streets of Higashiyama.",
        address: "Kiyomizu-dera, Kyoto",
        latitude: 34.9949,
        longitude: 135.785,
        startTime: day(2, 13),
        endTime: day(2, 15),
        order: 7,
      },
      {
        title: "Gion evening walk",
        description: "Lantern-lit lanes and a quiet end to the day.",
        address: "Gion, Kyoto",
        latitude: 35.0037,
        longitude: 135.7778,
        startTime: day(2, 18),
        endTime: day(2, 19, 30),
        order: 8,
      },
      {
        title: "Kuromon breakfast and shopping",
        description: "Market breakfast, then a last pass through Shinsaibashi.",
        address: "Kuromon Ichiba Market, Osaka",
        latitude: 34.665,
        longitude: 135.506,
        startTime: day(3, 9),
        endTime: day(3, 11, 30),
        order: 9,
      },
      {
        title: "Airport transfer",
        description: "Head to KIX with time for the flight home.",
        address: "Kansai International Airport",
        latitude: 34.4347,
        longitude: 135.244,
        startTime: day(3, 15),
        endTime: day(3, 16),
        order: 10,
      },
    ];

    const trip = await prisma.trip.create({
      data: {
        title: "Sample: Osaka, Nara & Kyoto",
        description:
          "A four-day sample journey through Kansai: Osaka street food, the deer of Nara and the temples of Kyoto. Use it to explore the planner, prayer times, nearby Halal food, expenses and the offline map.",
        imageUrl:
          "https://images.unsplash.com/photo-1528360983277-13d401cdc186?auto=format&fit=crop&w=1600&q=80",
        startDate,
        endDate: day(3, 23, 59),
        destinationCity: "Osaka",
        destinationLat: 34.6937,
        destinationLng: 135.5023,
        travelers: ["Aisyah", "Omar"],
        localCurrency: "MYR",
        userId: req.user!.id,
        members: { create: { userId: req.user!.id, role: "OWNER" } },
        locations: { create: locations },
        activities: { create: activities },
        budget: {
          create: {
            currency: "MYR",
            totalAmount: 6000,
            categoryBudgets: {
              TRANSPORT: 1200,
              ACCOMMODATION: 2500,
              FOOD: 1200,
              ACTIVITIES: 800,
              SHOPPING: 300,
            },
          },
        },
      },
      include: {
        _count: {
          select: { locations: true, activities: true, expenses: true },
        },
      },
    });

    const { _count, ...rest } = trip;
    res.status(201).json({ ...rest, role: "OWNER", counts: _count });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to create the sample trip" });
  }
});


// POST /api/trips/:id/set-dates – move a draft plan onto real dates
router.post("/:id/set-dates", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(setTripDatesSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
      },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    const deltaSeconds = Math.round(
      (body.startDate.getTime() - trip.startDate.getTime()) / 1000,
    );

    const updated = await prisma.$transaction(async (tx) => {
      if (deltaSeconds !== 0) {
        await tx.$executeRaw`
          UPDATE "ItineraryActivity"
          SET "startTime" = "startTime" + make_interval(secs => ${deltaSeconds}),
              "endTime" = "endTime" + make_interval(secs => ${deltaSeconds})
          WHERE "tripId" = ${trip.id}
        `;
        await tx.$executeRaw`
          UPDATE "TripExpense"
          SET "expenseDate" = "expenseDate" + make_interval(secs => ${deltaSeconds})
          WHERE "tripId" = ${trip.id}
        `;
      }

      return tx.trip.update({
        where: { id: trip.id },
        data: {
          startDate: body.startDate,
          endDate: body.endDate,
          isDraft: false,
        },
      });
    });

    res.json({ trip: updated, shiftedSeconds: deltaSeconds });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to set the trip dates" });
  }
});

// GET /api/trips/:id/comments – comments for trip members and the owner.
router.get("/:id/comments", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      select: { id: true, userId: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const comments = await prisma.tripComment.findMany({
      where: { tripId: trip.id },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: commentSelect,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(
      comments.map((comment) =>
        serializeComment(comment, {
          viewerId: req.user!.id,
          ownerId: trip.userId,
          isAdmin: req.user!.role === "ADMIN",
        }),
      ),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load comments" });
  }
});

// POST /api/trips/:id/comments – comment as a trip member.
router.post("/:id/comments", commentLimit, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(createTripCommentSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      select: { id: true, userId: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    let parentId: string | null = null;
    let parentUserId: string | null = null;
    if (body.parentId) {
      const parent = await prisma.tripComment.findFirst({
        where: { id: body.parentId, tripId: trip.id },
        select: { id: true, userId: true, parentId: true },
      });
      if (!parent) {
        res.status(400).json({ error: "Parent comment not found" });
        return;
      }
      parentId = parent.parentId ?? parent.id;
      parentUserId = parent.userId;
    }

    const comment = await prisma.tripComment.create({
      data: {
        tripId: trip.id,
        userId: req.user!.id,
        body: body.body,
        parentId,
      },
      select: commentSelect,
    });

    void notifyTripOwner({
      tripId: trip.id,
      ownerId: trip.userId,
      actorId: req.user!.id,
    }).catch((notificationError) => {
      console.error("Failed to notify trip owner:", notificationError);
    });

    if (parentUserId && parentUserId !== trip.userId) {
      void notifyCommentRecipient({
        userId: parentUserId,
        tripId: trip.id,
        actorId: req.user!.id,
      }).catch((notificationError) => {
        console.error("Failed to notify parent author:", notificationError);
      });
    }

    res.status(201).json(
      serializeComment(comment, {
        viewerId: req.user!.id,
        ownerId: trip.userId,
        isAdmin: req.user!.role === "ADMIN",
      }),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to post comment" });
  }
});

// PATCH /api/trips/:id/comments/:commentId – edit an own comment.
router.patch("/:id/comments/:commentId", commentLimit, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(createTripCommentSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      select: { id: true, userId: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const comment = await prisma.tripComment.findFirst({
      where: {
        id: req.params.commentId as string,
        tripId: trip.id,
      },
      select: { id: true, userId: true },
    });
    if (!comment) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }
    if (comment.userId !== req.user!.id) {
      res.status(403).json({ error: "You can only edit your own comment" });
      return;
    }

    const updated = await prisma.tripComment.update({
      where: { id: comment.id },
      data: { body: body.body },
      select: commentSelect,
    });
    res.json(
      serializeComment(updated, {
        viewerId: req.user!.id,
        ownerId: trip.userId,
        isAdmin: req.user!.role === "ADMIN",
      }),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update comment" });
  }
});

// DELETE /api/trips/:id/comments/:commentId – author, owner or admin.
router.delete("/:id/comments/:commentId", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      select: { id: true, userId: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const comment = await prisma.tripComment.findFirst({
      where: {
        id: req.params.commentId as string,
        tripId: trip.id,
      },
      select: { id: true, userId: true },
    });
    if (!comment) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    const isAuthor = comment.userId === req.user!.id;
    const isOwner = trip.userId === req.user!.id;
    if (!isAuthor && !isOwner && req.user!.role !== "ADMIN") {
      res.status(403).json({ error: "You cannot delete this comment" });
      return;
    }

    await prisma.tripComment.delete({ where: { id: comment.id } });
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete comment" });
  }
});

// PATCH /api/trips/:id/visibility – owner shares the plan with followers
router.patch("/:id/visibility", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(updateTripVisibilitySchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...MANAGE_ROLES])),
      },
      select: { id: true, userId: true, visibility: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const updated = await prisma.trip.update({
      where: { id: trip.id },
      data: { visibility: body.visibility },
      select: { id: true, visibility: true },
    });

    if (trip.visibility !== updated.visibility) {
      void recordTripEvent({
        tripId: trip.id,
        actorId: req.user!.id,
        type:
          updated.visibility === "FOLLOWERS"
            ? "SHARED_FOLLOWERS"
            : "SHARING_STOPPED",
        metadata: { visibility: updated.visibility },
      });
    }

    try {
      if (body.visibility === "FOLLOWERS") {
        const followers = await prisma.follow.findMany({
          where: { followingId: trip.userId },
          select: {
            follower: {
              select: { id: true, notifyTripShares: true },
            },
          },
        });
        const recipients = followers
          .filter((row) => row.follower.notifyTripShares)
          .map((row) => row.follower.id);
        if (recipients.length > 0) {
          await prisma.notification.createMany({
            data: recipients.map((userId) => ({
              userId,
              actorId: trip.userId,
              type: "TRIP_SHARED",
              tripId: trip.id,
            })),
            skipDuplicates: true,
          });
        }
      } else {
        await prisma.notification.deleteMany({
          where: { type: "TRIP_SHARED", tripId: trip.id },
        });
      }
    } catch (notificationError) {
      // Visibility is the source of truth; notifications are best-effort.
      console.error(
        "Failed to sync trip-share notifications:",
        notificationError,
      );
    }

    res.json(updated);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update trip visibility" });
  }
});

// GET /api/trips/:id/activity – recent membership and sharing activity.
router.get("/:id/activity", async (req: AuthRequest, res) => {
  try {
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const events = await prisma.tripEvent.findMany({
      where: { tripId: trip.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        type: true,
        metadata: true,
        createdAt: true,
        actor: {
          select: { id: true, username: true, name: true, image: true },
        },
      },
    });

    res.setHeader("Cache-Control", "no-store");
    res.json(
      events.map((event) => ({
        id: event.id,
        type: event.type,
        metadata: event.metadata,
        createAt: event.createdAt.toISOString(),
        actor: {
          id: event.actor.id,
          username: event.actor.username ?? "",
          name: event.actor.name,
          image: event.actor.image,
        },
      })),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load trip activity" });
  }
});

// PATCH /api/trips/:id – update trip details/cover
router.patch("/:id", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.id as string;
    const body = parseBody(updateTripSchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: tripId,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
      },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    if (trip.isDraft && (body.startDate || body.endDate)) {
      res.status(400).json({
        error: "Use Set dates to move a draft plan onto real dates",
      });
      return;
    }

    const startDate = body.startDate ?? trip.startDate;
    const endDate = body.endDate ?? trip.endDate;
    if (endDate < startDate) {
      res.status(400).json({ error: "End date cannot be before the start date" });
      return;
    }

    const updated = await prisma.trip.update({
      where: { id: tripId },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined
          ? { description: body.description }
          : {}),
        ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
        ...(body.imageCredit !== undefined
          ? { imageCredit: body.imageCredit }
          : {}),
        ...(body.imageCreditUrl !== undefined
          ? { imageCreditUrl: body.imageCreditUrl }
          : {}),
        ...(body.localCurrency !== undefined
          ? { localCurrency: body.localCurrency }
          : {}),
        startDate,
        endDate,
      },
    });

    res.json(updated);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update trip" });
  }
});

// DELETE /api/trips/:id – delete trip and related data
router.delete("/:id", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.id as string;
    const trip = await prisma.trip.findFirst({
      where: {
        id: tripId,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, ["OWNER"])),
      },
      include: { photos: { select: { key: true } } },
    });

    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    // Locations, activities, expenses, and budget cascade from Trip.
    await prisma.trip.delete({ where: { id: tripId } });
    void deleteStoredObjects(trip.photos.map((photo) => photo.key));

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete trip" });
  }
});

// POST /api/trips/:tripId/locations/sync-from-activities
router.post(
  "/:tripId/locations/sync-from-activities",
  async (req: AuthRequest, res) => {
    try {
      const { tripId } = req.params;
      const locations = await syncTripLocationsFromActivities(
        tripId,
        req.user!.id,
      );
      if (!locations) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }
      res.json(locations);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to sync locations from activities" });
    }
  },
);

// POST /api/trips/:tripId/locations – add location
// body: { address, locationTitle?, latitude?, longitude? }
router.post("/:tripId/locations", async (req: AuthRequest, res) => {
  try {
    const { tripId } = req.params;
    const body = parseBody(addLocationSchema, req, res);
    if (!body) return;

    const { address, locationTitle, latitude, longitude } = body;
    const hasCoords = latitude != null && longitude != null;

    const trip = await prisma.trip.findFirst({
      where: { id: tripId, ...tripMemberFilter(req.user!.id, [...EDIT_ROLES]) },
      include: { locations: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    let resolvedLat = latitude;
    let resolvedLng = longitude;
    const resolvedTitle =
      locationTitle?.trim() || address?.trim() || "Location";

    if (!hasCoords) {
      if (!address?.trim()) {
        res.status(400).json({ error: "address or latitude/longitude required" });
        return;
      }
      const geocoded = await geocodeAddress(address);
      resolvedLat = geocoded.latitude;
      resolvedLng = geocoded.longitude;
    }

    const location = await ensureTripLocation(
      tripId,
      {
        locationTitle: resolvedTitle,
        address: address ?? null,
        latitude: resolvedLat,
        longitude: resolvedLng,
      },
      trip.locations,
    );
    if (!location) {
      res.status(400).json({ error: "Could not resolve location coordinates" });
      return;
    }

    const isNew = !trip.locations.some((loc) => loc.id === location.id);
    res.status(isNew ? 201 : 200).json(location);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to add location" });
  }
});

export default router;
