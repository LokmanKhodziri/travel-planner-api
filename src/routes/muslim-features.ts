import type { Response } from "express";
import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { placesLookupLimit } from "../middleware/rate-limit.js";
import { prisma } from "../lib/prisma.js";
import { getAccessibleTrip, resolveTripCoordinates } from "../lib/trip-utils.js";
import { getPrayerTimings } from "../services/aladhan.js";
import {
  findNearbyActivities,
  findNearbyHalal,
  findNearbyMosques,
  getPlacesProvider,
} from "../services/places.js";
import {
  findActivitiesAlongRouteGeoapify,
  findHalalAlongRouteGeoapify,
  findMosquesAlongRouteGeoapify,
} from "../services/geoapify.js";
import {
  nearbyQuerySchema,
  parseQuery,
  prayerTimesQuerySchema,
  recommendationsQuerySchema,
  routeQuerySchema,
} from "../lib/validation.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

function activityDateKey(activity: { startTime: Date }) {
  return activity.startTime.toISOString().slice(0, 10);
}

async function getTripCoordsOrError(req: AuthRequest, res: Response) {
  const tripId = req.params.tripId as string;
  const trip = await getAccessibleTrip(tripId, req.user!.id);
  if (!trip) {
    res.status(404).json({ error: "Trip not found" });
    return null;
  }

  const coords = resolveTripCoordinates(trip);
  if (!coords) {
    res.status(400).json({
      error:
        "Add at least one location to this trip before using Muslim-friendly features.",
    });
    return null;
  }

  return { trip, coords };
}

// GET /api/trips/:tripId/prayer-times?date=YYYY-MM-DD
router.get("/prayer-times", async (req: AuthRequest, res) => {
  try {
    const query = parseQuery(prayerTimesQuerySchema, req, res);
    if (!query) return;

    const context = await getTripCoordsOrError(req, res);
    if (!context) return;

    const settings = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        prayerMethod: true,
        asrSchool: true,
        highLatitudeRule: true,
      },
    });

    const timings = await getPrayerTimings(
      context.coords.latitude,
      context.coords.longitude,
      query.date,
      {
        method: settings?.prayerMethod ?? 2,
        school: settings?.asrSchool ?? 0,
        latitudeAdjustmentMethod: settings?.highLatitudeRule ?? null,
      },
    );
    res.json(timings);
  } catch (e) {
    console.error(e);
    res
      .status(500)
      .json({ error: (e as Error).message ?? "Failed to fetch prayer times" });
  }
});

// GET /api/trips/:tripId/nearby/mosques?radius=5000&latitude=&longitude=
router.get("/nearby/mosques", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const context = await getTripCoordsOrError(req, res);
    if (!context) return;

    const query = parseQuery(nearbyQuerySchema, req, res);
    if (!query) return;

    const latitude = query.latitude ?? context.coords.latitude;
    const longitude = query.longitude ?? context.coords.longitude;
    const radius = query.radius ?? 5000;
    const places = await findNearbyMosques(latitude, longitude, radius);

    res.json(places);
  } catch (e) {
    console.error(e);
    res
      .status(500)
      .json({ error: (e as Error).message ?? "Failed to fetch mosques" });
  }
});

// GET /api/trips/:tripId/nearby/halal?radius=5000
router.get("/nearby/halal", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const context = await getTripCoordsOrError(req, res);
    if (!context) return;

    const query = parseQuery(nearbyQuerySchema, req, res);
    if (!query) return;

    const latitude = query.latitude ?? context.coords.latitude;
    const longitude = query.longitude ?? context.coords.longitude;
    const radius = query.radius ?? 5000;
    const places = await findNearbyHalal(latitude, longitude, radius);

    res.json(places);
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: (e as Error).message ?? "Failed to fetch Halal restaurants",
    });
  }
});

// GET /api/trips/:tripId/nearby/activities?radius=5000&latitude=&longitude=
router.get("/nearby/activities", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const context = await getTripCoordsOrError(req, res);
    if (!context) return;

    const query = parseQuery(nearbyQuerySchema, req, res);
    if (!query) return;

    const latitude = query.latitude ?? context.coords.latitude;
    const longitude = query.longitude ?? context.coords.longitude;
    const radius = query.radius ?? 5000;
    const places = await findNearbyActivities(latitude, longitude, radius, {
      limit: 12,
    });

    res.json(places);
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: (e as Error).message ?? "Failed to fetch nearby food and attractions",
    });
  }
});

// GET /api/trips/:tripId/nearby/route?date=YYYY-MM-DD&buffer=500
router.get("/nearby/route", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const query = parseQuery(routeQuerySchema, req, res);
    if (!query) return;

    const trip = await getAccessibleTrip(tripId, req.user!.id);
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const buffer = query.buffer ?? 500;
    const stops = trip.activities
      .filter(
        (activity) =>
          activityDateKey(activity) === query.date &&
          activity.latitude != null &&
          activity.longitude != null,
      )
      .sort((left, right) => left.startTime.getTime() - right.startTime.getTime());
    const coordinates = stops.map(
      (activity) => [activity.longitude!, activity.latitude!] as [number, number],
    );

    let center = coordinates.length > 0
      ? {
          latitude:
            coordinates.reduce((total, [, latitude]) => total + latitude, 0) /
            coordinates.length,
          longitude:
            coordinates.reduce((total, [longitude]) => total + longitude, 0) /
            coordinates.length,
        }
      : null;

    if (!center) {
      const context = await getTripCoordsOrError(req, res);
      if (!context) return;
      center = {
        latitude: context.coords.latitude,
        longitude: context.coords.longitude,
      };
    }

    const provider = getPlacesProvider();
    const useRouteSearch =
      provider === "geoapify" && coordinates.length >= 2;

    let mosques;
    let halal;
    let explore;

    if (useRouteSearch) {
      [mosques, halal, explore] = await Promise.all([
        findMosquesAlongRouteGeoapify(coordinates, buffer),
        findHalalAlongRouteGeoapify(coordinates, buffer),
        findActivitiesAlongRouteGeoapify(coordinates, buffer),
      ]);
    } else {
      const radius = coordinates.length === 1 ? Math.max(buffer, 1000) : 5000;
      [mosques, halal, explore] = await Promise.all([
        findNearbyMosques(center.latitude, center.longitude, radius),
        findNearbyHalal(center.latitude, center.longitude, radius),
        findNearbyActivities(center.latitude, center.longitude, radius, {
          limit: 12,
        }),
      ]);
    }

    res.json({
      date: query.date,
      buffer,
      stops: coordinates.length,
      source: provider,
      mosques,
      halal,
      explore,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: (e as Error).message ?? "Failed to fetch places along the route",
    });
  }
});

// GET /api/trips/:tripId/activity-recommendations?radius=5000
router.get("/activity-recommendations", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const trip = await getAccessibleTrip(tripId, req.user!.id);
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    if (trip.locations.length === 0) {
      res.status(400).json({
        error: "Add at least one location to this trip before getting recommendations.",
      });
      return;
    }

    const query = parseQuery(recommendationsQuerySchema, req, res);
    if (!query) return;

    const radius = query.radius ?? 5000;
    const excludeIds = query.exclude
      ? query.exclude.split(",").map((id) => id.trim()).filter(Boolean)
      : [];
    const extended = query.extended === "true" || query.extended === "1";
    const rows = await Promise.all(
      trip.locations.slice(0, 5).map(async (location) => {
        try {
          const recommendations = await findNearbyActivities(
            location.latitude,
            location.longitude,
            radius,
            { excludeIds, extended },
          );

          return {
            sourceLocation: {
              id: location.id,
              title: location.locationTitle,
              latitude: location.latitude,
              longitude: location.longitude,
            },
            recommendations,
            error: null,
          };
        } catch (e) {
          return {
            sourceLocation: {
              id: location.id,
              title: location.locationTitle,
              latitude: location.latitude,
              longitude: location.longitude,
            },
            recommendations: [],
            error: (e as Error).message,
          };
        }
      }),
    );

    res.json({
      radius,
      source: `${getPlacesProvider() === "geoapify" ? "Geoapify" : "Google Places"} (cached)`,
      attribution:
        getPlacesProvider() === "geoapify"
          ? "Powered by Geoapify · © OpenStreetMap contributors"
          : undefined,
      note: "Recommendations are based on your saved trip locations. Places already in your itinerary are hidden automatically.",
      rows,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: (e as Error).message ?? "Failed to fetch activity recommendations",
    });
  }
});

export default router;
