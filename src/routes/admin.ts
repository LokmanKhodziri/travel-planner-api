import { Router } from "express";
import {
  requireAdmin,
  ACCESS_TOKEN_MINUTES,
  REFRESH_TOKEN_DAYS,
  SESSION_TIMEOUT_MINUTES,
  type AuthRequest,
} from "../middleware/auth.js";
import { placesLookupLimit, PLACES_LOOKUP_MAX_PER_MINUTE, PLACES_SEARCH_MAX_PER_MINUTE } from "../middleware/rate-limit.js";
import { getCacheEntryCount, getExternalCallCounts } from "../lib/ttl-cache.js";
import { googleFallbackAllowed } from "../lib/provider-guard.js";
import { prisma } from "../lib/prisma.js";
import { paginate, toPagination } from "../lib/pagination.js";
import {
  paginationQuerySchema,
  parseBody,
  parseQuery,
  updateReportSchema,
} from "../lib/validation.js";
import { findNearbyHalal, findNearbyMosques, getPlacesProvider, type NearbyPlace } from "../services/places.js";
import { getTripCoverImage } from "../services/geoapify.js";
import { fetchWithTimeout } from "../lib/ttl-cache.js";

const router = Router();

router.use(requireAdmin);

type SourceLocation = {
  id: string;
  locationTitle: string;
  latitude: number;
  longitude: number;
  trip: {
    title: string;
    user: {
      email: string;
      name: string | null;
    };
  };
};

async function getRecentSourceLocations(): Promise<SourceLocation[]> {
  return prisma.location.findMany({
    orderBy: { createAt: "desc" },
    take: 5,
    select: {
      id: true,
      locationTitle: true,
      latitude: true,
      longitude: true,
      trip: {
        select: {
          title: true,
          user: { select: { email: true, name: true } },
        },
      },
    },
  });
}

async function buildNearbyAdminRows(
  finder: (latitude: number, longitude: number, radius?: number) => Promise<NearbyPlace[]>,
) {
  const sourceLocations = await getRecentSourceLocations();

  return Promise.all(
    sourceLocations.map(async (location) => {
      try {
        const places = await finder(location.latitude, location.longitude, 5000);
        return {
          source: {
            id: location.id,
            title: location.locationTitle,
            latitude: location.latitude,
            longitude: location.longitude,
            tripTitle: location.trip.title,
            userEmail: location.trip.user.email,
            userName: location.trip.user.name,
          },
          places: places.slice(0, 5),
          error: null,
        };
      } catch (e) {
        return {
          source: {
            id: location.id,
            title: location.locationTitle,
            latitude: location.latitude,
            longitude: location.longitude,
            tripTitle: location.trip.title,
            userEmail: location.trip.user.email,
            userName: location.trip.user.name,
          },
          places: [],
          error: (e as Error).message,
        };
      }
    }),
  );
}

router.get("/summary", async (_req, res) => {
  try {
    const [users, trips, locations, activities, activeSessions, openReports] =
      await Promise.all([
        prisma.user.count(),
        prisma.trip.count(),
        prisma.location.count(),
        prisma.itineraryActivity.count(),
        prisma.session.count({ where: { expires: { gt: new Date() } } }),
        prisma.userReport.count({ where: { status: "OPEN" } }),
      ]);

    res.json({ users, trips, locations, activities, activeSessions, openReports });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load admin summary" });
  }
});

router.get("/users", async (req, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const { page, limit } = query;
    const [total, users] = await Promise.all([
      prisma.user.count(),
      prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
        select: {
          id: true,
          email: true,
          name: true,
          image: true,
          role: true,
          createdAt: true,
          _count: {
            select: { trip: true, sessions: true },
          },
        },
      }),
    ]);

    res.json(paginate(users, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load users" });
  }
});

router.get("/trips", async (req, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const { page, limit } = query;
    const [total, trips] = await Promise.all([
      prisma.trip.count(),
      prisma.trip.findMany({
        orderBy: { createAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
        select: {
          id: true,
          title: true,
          startDate: true,
          endDate: true,
          createAt: true,
          user: {
            select: { id: true, email: true, name: true },
          },
          _count: {
            select: { locations: true, activities: true },
          },
        },
      }),
    ]);

    res.json(paginate(trips, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load trips" });
  }
});

router.get("/locations", async (req, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const { page, limit } = query;
    const [total, locations] = await Promise.all([
      prisma.location.count(),
      prisma.location.findMany({
        orderBy: { createAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
        select: {
          id: true,
          locationTitle: true,
          latitude: true,
          longitude: true,
          order: true,
          createAt: true,
          trip: {
            select: {
              id: true,
              title: true,
              user: { select: { email: true, name: true } },
            },
          },
        },
      }),
    ]);

    res.json(paginate(locations, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load locations" });
  }
});

router.get("/prayer-facilities", placesLookupLimit, async (_req, res) => {
  try {
    const rows = await buildNearbyAdminRows(findNearbyMosques);
    res.json({
      source: `${getPlacesProvider() === "geoapify" ? "Geoapify" : "Google Places"} (cached)`,
      note: "Prayer facilities are discovered around the 5 most recent saved trip locations and are not stored in the database.",
      rows,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load prayer facilities" });
  }
});

router.get("/halal-restaurants", placesLookupLimit, async (_req, res) => {
  try {
    const rows = await buildNearbyAdminRows(findNearbyHalal);
    res.json({
      source: `${getPlacesProvider() === "geoapify" ? "Geoapify" : "Google Places"} (cached)`,
      note: "Halal restaurants are discovered around the 5 most recent saved trip locations and are not stored in the database.",
      rows,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load Halal restaurants" });
  }
});

router.get("/feedback", async (req, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const { page, limit } = query;
    const [total, feedback] = await Promise.all([
      prisma.feedback.count(),
      prisma.feedback.findMany({
        orderBy: { createAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
        include: {
          user: { select: { email: true, name: true } },
        },
      }),
    ]);

    res.json(paginate(feedback, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load feedback" });
  }
});

router.get("/reports", async (req, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const { page, limit } = query;
    const [total, reports] = await Promise.all([
      prisma.userReport.count(),
      prisma.userReport.findMany({
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        take: limit,
        skip: (page - 1) * limit,
        select: {
          id: true,
          reason: true,
          details: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          reporter: {
            select: { id: true, email: true, name: true, username: true },
          },
          reported: {
            select: { id: true, email: true, name: true, username: true },
          },
        },
      }),
    ]);

    res.json(paginate(reports, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load reports" });
  }
});

router.patch("/reports/:reportId", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(updateReportSchema, req, res);
    if (!body) return;

    const existing = await prisma.userReport.findUnique({
      where: { id: req.params.reportId as string },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ error: "Report not found" });
      return;
    }

    const report = await prisma.userReport.update({
      where: { id: existing.id },
      data: {
        status: body.status,
        resolvedAt: body.status === "RESOLVED" ? new Date() : null,
        resolvedBy: body.status === "RESOLVED" ? req.user!.id : null,
      },
      select: {
        id: true,
        reason: true,
        details: true,
        status: true,
        createdAt: true,
        resolvedAt: true,
        reporter: {
          select: { id: true, email: true, name: true, username: true },
        },
        reported: {
          select: { id: true, email: true, name: true, username: true },
        },
      },
    });

    res.json(report);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update report" });
  }
});

router.get("/provider-check", async (req, res) => {
  const latitude = Number(req.query.latitude ?? 13.7563);
  const longitude = Number(req.query.longitude ?? 100.5018);
  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (!apiKey) {
    res.json({ ok: false, error: "GEOAPIFY_API_KEY is not configured" });
    return;
  }

  const base = {
    style: "osm-bright",
    width: "300",
    height: "150",
    center: `lonlat:${longitude},${latitude}`,
    zoom: "12",
    format: "jpeg",
    apiKey,
  };
  const variants: Array<{
    name: string;
    width: string;
    height: string;
  }> = [
    { name: "300x150", width: "300", height: "150" },
    { name: "600x400", width: "600", height: "400" },
    { name: "800x400", width: "800", height: "400" },
    { name: "900x420", width: "900", height: "420" },
  ];
  const marker = `lonlat:${longitude},${latitude};type:circle;color:#2563eb;size:36`;

  const results: Array<Record<string, unknown>> = [];
  try {
    const cover = await getTripCoverImage(latitude, longitude);
    results.push({
      name: "real",
      ok: true,
      contentType: cover.contentType,
      bytes: Buffer.from(cover.data, "base64").length,
    });
  } catch (e) {
    results.push({ name: "real", ok: false, error: (e as Error).message });
  }
  for (const variant of variants) {
    const params = new URLSearchParams({
      ...base,
      width: variant.width,
      height: variant.height,
      marker,
    });
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(
        `https://api.geoapify.com/v1/staticmap?${params.toString()}`,
        12_000,
      );
      const body = response.ok
        ? ""
        : (await response.text().catch(() => "")).slice(0, 300);
      results.push({
        name: variant.name,
        status: response.status,
        contentType: response.headers.get("content-type"),
        ms: Date.now() - started,
        error: body || undefined,
      });
    } catch (e) {
      results.push({
        name: variant.name,
        status: 0,
        ms: Date.now() - started,
        error: (e as Error).message,
      });
    }
  }

  res.json({ latitude, longitude, results });
});

router.get("/settings", async (_req, res) => {
  res.json({
    sessionTimeoutMinutes: SESSION_TIMEOUT_MINUTES,
    accessTokenMinutes: ACCESS_TOKEN_MINUTES,
    refreshTokenDays: REFRESH_TOKEN_DAYS,
    rateLimits: {
      placesLookupPerMinute: PLACES_LOOKUP_MAX_PER_MINUTE,
      placesSearchPerMinute: PLACES_SEARCH_MAX_PER_MINUTE,
    },
    adminEmails: (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim())
      .filter(Boolean),
    apiUrl: process.env.API_URL ?? "http://localhost:4000",
    frontendUrl: process.env.FRONTEND_URL ?? "http://localhost:3000",
    oauth: {
      googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      facebookConfigured: Boolean(process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET),
    },
    externalCalls: {
      sinceProcessStartSeconds: Math.round(process.uptime()),
      cacheEntries: getCacheEntryCount(),
      ...getExternalCallCounts(),
    },
    integrations: {
      googleMapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
      googlePlacesConfigured: Boolean(process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY),
      geoapifyConfigured: Boolean(process.env.GEOAPIFY_API_KEY),
      googleFallbackAllowed: googleFallbackAllowed(),
      placesProvider: getPlacesProvider(),
      aladhanBase: process.env.ALADHAN_API_BASE ?? "https://api.aladhan.com/v1",
    },
  });
});

export default router;
