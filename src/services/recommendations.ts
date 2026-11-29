import { prisma } from "../lib/prisma.js";
import { findNearbyActivities, getPlacesProvider } from "./places.js";

export interface RecommendationOptions {
  radius?: number;
  excludeIds?: string[];
  extended?: boolean;
}

export interface RecommendationRow {
  sourceLocation: {
    id: string;
    title: string;
    latitude: number;
    longitude: number;
  };
  recommendations: Awaited<ReturnType<typeof findNearbyActivities>>;
  error: string | null;
}

export interface ActivityRecommendations {
  radius: number;
  source: string;
  attribution?: string;
  note: string;
  rows: RecommendationRow[];
}

/**
 * Shared by the synchronous endpoint and the background worker.
 */
export async function buildActivityRecommendations(
  tripId: string,
  options: RecommendationOptions = {},
): Promise<ActivityRecommendations> {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      locations: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          locationTitle: true,
          latitude: true,
          longitude: true,
        },
      },
    },
  });

  if (!trip) throw new Error("Trip not found");
  if (trip.locations.length === 0) {
    throw new Error(
      "Add at least one location to this trip before getting recommendations.",
    );
  }

  const radius = options.radius ?? 5000;
  const excludeIds = options.excludeIds ?? [];
  const extended = options.extended ?? false;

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

  return {
    radius,
    source: `${getPlacesProvider() === "geoapify" ? "Geoapify" : "Google Places"} (cached)`,
    attribution:
      getPlacesProvider() === "geoapify"
        ? "Powered by Geoapify · © OpenStreetMap contributors"
        : undefined,
    note: "Recommendations are based on your saved trip locations. Places already in your itinerary are hidden automatically.",
    rows,
  };
}
