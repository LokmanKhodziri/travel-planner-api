import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { placesLookupLimit } from "../middleware/rate-limit.js";
import { prisma } from "../lib/prisma.js";
import { geocodeAddress } from "../services/geocode.js";
import { getSmartTravelEstimate } from "../services/distance-matrix.js";
import { ensureTripLocation } from "../lib/trip-utils.js";
import { recordTripEvent } from "../lib/trip-events.js";
import {
  applyOptimizedDaySchema,
  createActivitySchema,
  optimizeDaySchema,
  parseBody,
  parseQuery,
  travelTimesQuerySchema,
  updateActivitySchema,
} from "../lib/validation.js";
import {
  dateKeyInTimeZone,
  optimizeDayRoute,
  type RouteActivity,
} from "../services/route-optimizer.js";
import { EDIT_ROLES, tripMemberFilter } from "../lib/trip-access.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

// GET /api/trips/:tripId/activities
router.get("/", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const trip = await prisma.trip.findFirst({
      where: { id: tripId, ...tripMemberFilter(req.user!.id) },
      select: { id: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const activities = await prisma.itineraryActivity.findMany({
      where: { tripId },
      orderBy: { startTime: "asc" },
    });
    res.json(activities);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch activities" });
  }
});

// POST /api/trips/:tripId/activities
router.post("/", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const body = parseBody(createActivitySchema, req, res);
    if (!body) return;

    const {
      title,
      description,
      address,
      latitude,
      longitude,
      startTime: start,
      endTime: end,
    } = body;

    const trip = await prisma.trip.findFirst({
      where: { id: tripId, ...tripMemberFilter(req.user!.id, [...EDIT_ROLES]) },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    if (body.clientId) {
      const existing = await prisma.itineraryActivity.findUnique({
        where: { clientId: body.clientId },
      });
      if (existing) {
        if (existing.tripId !== tripId) {
          res.status(409).json({ error: "Client id already used" });
          return;
        }
        res.json({ ...existing, syncedLocation: null });
        return;
      }
    }

    let resolvedLatitude = latitude;
    let resolvedLongitude = longitude;
    const trimmedAddress = address?.trim() ?? "";

    if (
      trimmedAddress &&
      (resolvedLatitude == null || resolvedLongitude == null)
    ) {
      try {
        const geocoded = await geocodeAddress(trimmedAddress);
        resolvedLatitude = geocoded.latitude;
        resolvedLongitude = geocoded.longitude;
      } catch (geocodeError) {
        console.error(geocodeError);
      }
    }

    const count = await prisma.itineraryActivity.count({ where: { tripId } });
    const activity = await prisma.itineraryActivity.create({
      data: {
        title,
        description: description ?? null,
        address: trimmedAddress || null,
        latitude: resolvedLatitude,
        longitude: resolvedLongitude,
        startTime: start,
        endTime: end,
        order: count,
        tripId,
        clientId: body.clientId ?? null,
      },
    });

    const syncedLocation = await ensureTripLocation(tripId, {
      locationTitle: title,
      address: trimmedAddress || null,
      latitude: resolvedLatitude,
      longitude: resolvedLongitude,
    });

    void recordTripEvent({
      tripId,
      actorId: req.user!.id,
      type: "ACTIVITY_ADDED",
      metadata: {
        title: activity.title,
        startTime: activity.startTime.toISOString(),
      },
    });

    res.status(201).json({ ...activity, syncedLocation });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to create activity" });
  }
});

// GET /api/trips/:tripId/activities/travel-times?date=YYYY-MM-DD&mode=driving|transit|walking
router.get("/travel-times", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const query = parseQuery(travelTimesQuerySchema, req, res);
    if (!query) return;

    const date = query.date ?? null;
    const preferredMode = query.mode ?? "driving";
    const orderParam = query.order ?? "";

    const trip = await prisma.trip.findFirst({
      where: { id: tripId, ...tripMemberFilter(req.user!.id) },
      select: { timeZone: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }
    const timeZone = trip.timeZone ?? "UTC";

    const activities = await prisma.itineraryActivity.findMany({
      where: { tripId, trip: tripMemberFilter(req.user!.id) },
      orderBy: { startTime: "asc" },
    });
    const locations = await prisma.location.findMany({
      where: { tripId },
      select: { locationTitle: true, latitude: true, longitude: true },
    });
    const locationByTitle = new Map(
      locations.map((location) => [
        location.locationTitle.trim().toLowerCase(),
        { latitude: location.latitude, longitude: location.longitude },
      ]),
    );
    const coordsFor = (activity: (typeof activities)[number]) => {
      if (activity.latitude != null && activity.longitude != null) {
        return {
          latitude: activity.latitude,
          longitude: activity.longitude,
        };
      }
      return (
        locationByTitle.get(activity.title.trim().toLowerCase()) ?? null
      );
    };
    let dayActivities = date
      ? activities.filter(
          (activity) =>
            dateKeyInTimeZone(activity.startTime, timeZone) === date,
        )
      : activities;

    if (orderParam) {
      const orderIds = orderParam.split(",").map((id) => id.trim()).filter(Boolean);
      const byId = new Map(dayActivities.map((activity) => [activity.id, activity]));
      dayActivities = orderIds
        .map((id) => byId.get(id))
        .filter((activity): activity is (typeof dayActivities)[number] =>
          Boolean(activity),
        );
    }

    const segments = await Promise.all(
      dayActivities.slice(0, -1).map(async (fromActivity, index) => {
        const toActivity = dayActivities[index + 1];
        const baseSegment = {
          fromActivityId: fromActivity.id,
          fromTitle: fromActivity.title,
          toActivityId: toActivity.id,
          toTitle: toActivity.title,
        };

        if (
          !coordsFor(fromActivity) ||
          !coordsFor(toActivity)
        ) {
          return {
            ...baseSegment,
            estimate: null,
            error:
              "Travel time needs coordinates. Add activities from recommendations to calculate it.",
          };
        }

        try {
          const fromCoords = coordsFor(fromActivity)!;
          const toCoords = coordsFor(toActivity)!;
          const estimate = await getSmartTravelEstimate(
            fromCoords,
            toCoords,
            preferredMode,
          );

          return { ...baseSegment, estimate, error: null };
        } catch (e) {
          return {
            ...baseSegment,
            estimate: null,
            error: (e as Error).message,
          };
        }
      }),
    );

    res.json({ date, mode: preferredMode, segments });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch travel times" });
  }
});

// POST /api/trips/:tripId/activities/optimize-day – preview an optimized day.
router.post("/optimize-day", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const body = parseBody(optimizeDaySchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: tripId,
        ...tripMemberFilter(req.user!.id, [...EDIT_ROLES]),
      },
      select: { id: true, timeZone: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const timeZone = trip.timeZone ?? "UTC";
    const activities = await prisma.itineraryActivity.findMany({
      where: { tripId },
      orderBy: { startTime: "asc" },
    });
    const dayActivities = activities.filter(
      (activity) => dateKeyInTimeZone(activity.startTime, timeZone) === body.date,
    );
    if (dayActivities.length < 2) {
      res.status(400).json({
        error: "Add at least two activities to this day before optimizing.",
      });
      return;
    }

    const locations = await prisma.location.findMany({
      where: { tripId },
      select: { locationTitle: true, latitude: true, longitude: true },
    });
    const locationByTitle = new Map(
      locations.map((location) => [
        location.locationTitle.trim().toLowerCase(),
        { latitude: location.latitude, longitude: location.longitude },
      ]),
    );

    const points: RouteActivity[] = [];
    for (const activity of dayActivities) {
      if (activity.latitude != null && activity.longitude != null) {
        points.push({
          id: activity.id,
          title: activity.title,
          latitude: activity.latitude,
          longitude: activity.longitude,
          startTime: activity.startTime,
          endTime: activity.endTime,
        });
        continue;
      }
      if (activity.address) {
        try {
          const geocoded = await geocodeAddress(activity.address);
          await prisma.itineraryActivity.update({
            where: { id: activity.id },
            data: {
              latitude: geocoded.latitude,
              longitude: geocoded.longitude,
            },
          });
          points.push({
            id: activity.id,
            title: activity.title,
            latitude: geocoded.latitude,
            longitude: geocoded.longitude,
            startTime: activity.startTime,
            endTime: activity.endTime,
          });
          continue;
        } catch {
          // Fall back to the matching saved location below.
        }
      }

      const saved = locationByTitle.get(activity.title.trim().toLowerCase());
      if (saved) {
        points.push({
          id: activity.id,
          title: activity.title,
          latitude: saved.latitude,
          longitude: saved.longitude,
          startTime: activity.startTime,
          endTime: activity.endTime,
        });
        continue;
      }

      res.status(400).json({
        error: `Could not find "${activity.title}" on the map. Add a more specific address.`,
      });
      return;
    }

    if (
      body.startActivityId &&
      !points.some((point) => point.id === body.startActivityId)
    ) {
      res.status(400).json({ error: "The start stop is not on this day." });
      return;
    }
    if (
      body.endActivityId &&
      !points.some((point) => point.id === body.endActivityId)
    ) {
      res.status(400).json({ error: "The end stop is not on this day." });
      return;
    }

    const result = await optimizeDayRoute({
      activities: points,
      mode: body.mode ?? "driving",
      startActivityId: body.startActivityId,
      endActivityId: body.endActivityId,
    });

    res.json({
      date: body.date,
      mode: body.mode ?? "driving",
      startActivityId: body.startActivityId ?? points[0].id,
      endActivityId: body.endActivityId ?? points[points.length - 1].id,
      ...result,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to optimize the route" });
  }
});

// POST /api/trips/:tripId/activities/optimize-day/apply – save the preview.
router.post("/optimize-day/apply", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const body = parseBody(applyOptimizedDaySchema, req, res);
    if (!body) return;

    const trip = await prisma.trip.findFirst({
      where: {
        id: tripId,
        ...tripMemberFilter(req.user!.id, [...EDIT_ROLES]),
      },
      select: { id: true, timeZone: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const timeZone = trip.timeZone ?? "UTC";
    const activities = await prisma.itineraryActivity.findMany({
      where: { tripId },
      select: { id: true, startTime: true },
    });
    const dayIds = new Set(
      activities
        .filter(
          (activity) =>
            dateKeyInTimeZone(activity.startTime, timeZone) === body.date,
        )
        .map((activity) => activity.id),
    );
    if (body.activities.some((activity) => !dayIds.has(activity.id))) {
      res.status(400).json({ error: "One of the stops is not on this day." });
      return;
    }
    if (body.activities.some((activity) => activity.endTime <= activity.startTime)) {
      res.status(400).json({ error: "An optimized stop has an invalid time." });
      return;
    }

    const results = await prisma.$transaction(
      body.activities.map((activity) =>
        prisma.itineraryActivity.updateMany({
          where: { id: activity.id, tripId },
          data: {
            startTime: activity.startTime,
            endTime: activity.endTime,
            order: activity.order,
            version: { increment: 1 },
          },
        }),
      ),
    );

    res.json({
      updated: results.reduce((total, result) => total + result.count, 0),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to apply the optimized route" });
  }
});

// PATCH /api/trips/:tripId/activities/:activityId
router.patch("/:activityId", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const { activityId } = req.params;
    const body = parseBody(updateActivitySchema, req, res);
    if (!body) return;

    const existing = await prisma.itineraryActivity.findFirst({
      where: {
        id: activityId,
        tripId,
        trip: tripMemberFilter(req.user!.id, [...EDIT_ROLES]),
      },
    });
    if (!existing) {
      res.status(404).json({ error: "Activity not found" });
      return;
    }

    const start = body.startTime ?? existing.startTime;
    const end = body.endTime ?? existing.endTime;
    if (end <= start) {
      res.status(400).json({ error: "Invalid activity time range" });
      return;
    }

    if (body.version !== undefined && body.version !== existing.version) {
      res.status(409).json({
        error:
          "This activity changed since you loaded it. Refresh and try again.",
        current: existing,
      });
      return;
    }

    const updateResult = await prisma.itineraryActivity.updateMany({
      where: { id: activityId, version: existing.version },
      data: {
        title: body.title ?? existing.title,
        description:
          body.description !== undefined ? body.description : existing.description,
        address: body.address !== undefined ? body.address : existing.address,
        latitude:
          body.latitude !== undefined ? body.latitude : existing.latitude,
        longitude:
          body.longitude !== undefined ? body.longitude : existing.longitude,
        startTime: start,
        endTime: end,
        version: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      const current = await prisma.itineraryActivity.findUnique({
        where: { id: activityId },
      });
      res.status(409).json({
        error:
          "This activity changed since you loaded it. Refresh and try again.",
        current,
      });
      return;
    }

    const activity = await prisma.itineraryActivity.findUniqueOrThrow({
      where: { id: activityId },
    });

    const addressSource =
      body.address !== undefined ? body.address : existing.address;
    const address = addressSource?.trim() ?? "";
    const syncedLocation =
      address || (activity.latitude != null && activity.longitude != null)
        ? await ensureTripLocation(tripId, {
            locationTitle: activity.title,
            address: address || null,
            latitude: activity.latitude,
            longitude: activity.longitude,
          })
        : null;

    res.json({ ...activity, syncedLocation });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update activity" });
  }
});

// DELETE /api/trips/:tripId/activities/:activityId
router.delete("/:activityId", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const activityId = req.params.activityId as string;

    const activity = await prisma.itineraryActivity.findFirst({
      where: {
        id: activityId,
        tripId,
        trip: tripMemberFilter(req.user!.id, [...EDIT_ROLES]),
      },
    });
    if (!activity) {
      res.status(404).json({ error: "Activity not found" });
      return;
    }

    await prisma.itineraryActivity.delete({ where: { id: activityId } });

    void recordTripEvent({
      tripId,
      actorId: req.user!.id,
      type: "ACTIVITY_DELETED",
      metadata: {
        title: activity.title,
        startTime: activity.startTime.toISOString(),
      },
    });

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete activity" });
  }
});

export default router;
