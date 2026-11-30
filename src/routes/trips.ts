import { Router } from "express";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { geocodeAddress } from "../services/geocode.js";
import { ensureTripLocation, syncTripLocationsFromActivities } from "../lib/trip-utils.js";
import { buildTripCalendar } from "../lib/ics.js";
import { deleteStoredObjects } from "../services/object-storage.js";
import { duplicateTripLimit } from "../middleware/rate-limit.js";
import {
  EDIT_ROLES,
  MANAGE_ROLES,
  READ_ROLES,
  tripMemberFilter,
} from "../lib/trip-access.js";
import {
  addLocationSchema,
  createTripSchema,
  duplicateTripSchema,
  parseBody,
  travelersSchema,
  updateGuestSuggestionSchema,
  updateTripSchema,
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
      include: {
        locations: { orderBy: { order: "asc" } },
        activities: { orderBy: { startTime: "asc" } },
        budget: true,
      },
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

    const title = (body.title ?? `Copy of ${source.title}`).slice(0, 200);

    const duplicate = await prisma.trip.create({
      data: {
        title,
        description: source.description,
        imageUrl: source.imageUrl,
        imageCredit: source.imageCredit,
        imageCreditUrl: source.imageCreditUrl,
        localCurrency: source.localCurrency,
        startDate,
        endDate,
        destinationCity: source.destinationCity,
        destinationLat: source.destinationLat,
        destinationLng: source.destinationLng,
        travelers: source.travelers,
        userId: req.user!.id,
        members: { create: { userId: req.user!.id, role: "OWNER" } },
        locations: {
          create: source.locations.map((location) => ({
            locationTitle: location.locationTitle,
            latitude: location.latitude,
            longitude: location.longitude,
            order: location.order,
          })),
        },
        activities: {
          create: source.activities.map((activity) => ({
            title: activity.title,
            description: activity.description,
            address: activity.address,
            latitude: activity.latitude,
            longitude: activity.longitude,
            startTime: activity.startTime,
            endTime: activity.endTime,
            order: activity.order,
          })),
        },
        budget: source.budget
          ? {
              create: {
                currency: source.budget.currency,
                totalAmount: source.budget.totalAmount,
                categoryBudgets:
                  source.budget.categoryBudgets ?? Prisma.JsonNull,
              },
            }
          : undefined,
      },
      include: {
        _count: {
          select: { locations: true, activities: true, expenses: true },
        },
      },
    });

    const { _count, ...rest } = duplicate;
    res.status(201).json({ ...rest, role: "OWNER", counts: _count });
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
    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...READ_ROLES])),
      },
      include: {
        locations: { orderBy: { order: "asc" } },
        _count: {
          select: { activities: true, expenses: true, suggestions: true },
        },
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

    const { members, _count, shareToken, ...rest } = trip;
    const role =
      req.user!.role === "ADMIN" ? "OWNER" : (members[0]?.role ?? null);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ...rest,
      role,
      ...(role === "OWNER" ? { shareToken } : {}),
      counts: _count,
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

    const trip = await prisma.trip.create({
      data: {
        title: body.title,
        description: body.description,
        imageUrl: body.imageUrl ?? null,
        imageCredit: body.imageCredit ?? null,
        imageCreditUrl: body.imageCreditUrl ?? null,
        localCurrency: body.localCurrency ?? null,
        startDate: body.startDate,
        endDate: body.endDate,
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
