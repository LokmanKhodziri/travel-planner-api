import type { NearbyPlace, PlaceOpeningPeriod } from "../services/places.js";
import type { AiTripDraft } from "./ai-schemas.js";
import {
  findNearbyActivities,
  findNearbyHalal,
  findNearbyMosques,
} from "../services/places.js";
import { geocodeAddress } from "../services/geocode.js";

export type HalalStatus = "certified" | "reported" | "unknown";

export interface VerifiedPlace {
  placeId: string;
  name: string;
  address: string;
  location: { lat: number; lng: number };
  category: string;
  openingHours?: string[];
  openingPeriods?: PlaceOpeningPeriod[];
  rating?: number;
  halalStatus: HalalStatus;
  verificationSource?: string;
}

export interface PlaceCatalogue {
  center: { latitude: number; longitude: number } | null;
  places: VerifiedPlace[];
  byPlaceId: Map<string, VerifiedPlace>;
}

const HALAL_RANK: Record<HalalStatus, number> = {
  unknown: 0,
  reported: 1,
  certified: 2,
};

export function normalizePlaceKey(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function verifiedPlaceFromNearby(
  place: NearbyPlace,
  input: {
    category?: string;
    halalStatus?: HalalStatus;
    verificationSource?: string;
  } = {},
): VerifiedPlace {
  return {
    placeId: place.id,
    name: place.name,
    address: place.address,
    location: { lat: place.latitude, lng: place.longitude },
    category: input.category ?? place.category ?? "Activity",
    openingHours: place.openingHours?.weekdayText,
    openingPeriods: place.openingHours?.periods,
    rating: place.rating,
    halalStatus: input.halalStatus ?? "unknown",
    verificationSource: input.verificationSource,
  };
}

function strongerHalal(
  left: HalalStatus,
  right: HalalStatus,
): HalalStatus {
  return HALAL_RANK[left] >= HALAL_RANK[right] ? left : right;
}

/** Deduplicate by Google/Geoapify place id and keep the strongest halal signal. */
export function mergeVerifiedPlaces(
  lists: VerifiedPlace[][],
): VerifiedPlace[] {
  const byId = new Map<string, VerifiedPlace>();
  for (const list of lists) {
    for (const place of list) {
      if (!place.placeId) continue;
      const existing = byId.get(place.placeId);
      if (!existing) {
        byId.set(place.placeId, place);
        continue;
      }
      byId.set(place.placeId, {
        ...existing,
        category: existing.category || place.category,
        openingHours: existing.openingHours ?? place.openingHours,
        openingPeriods: existing.openingPeriods ?? place.openingPeriods,
        rating: existing.rating ?? place.rating,
        halalStatus: strongerHalal(existing.halalStatus, place.halalStatus),
        verificationSource:
          existing.verificationSource ?? place.verificationSource,
      });
    }
  }
  return [...byId.values()];
}

export function resolveVerifiedPlace(
  places: VerifiedPlace[],
  input: {
    placeId?: string | null;
    title?: string | null;
    address?: string | null;
  },
): VerifiedPlace | null {
  if (input.placeId) {
    const exact = places.find((place) => place.placeId === input.placeId);
    if (exact) return exact;
  }

  const title = normalizePlaceKey(input.title);
  if (title) {
    const byName = places.filter(
      (place) => normalizePlaceKey(place.name) === title,
    );
    if (byName.length === 1) return byName[0];
  }

  const address = normalizePlaceKey(input.address);
  if (address.length >= 8) {
    const byAddress = places.filter((place) => {
      const candidate = normalizePlaceKey(place.address);
      return candidate.length >= 8 && (candidate.includes(address) || address.includes(candidate));
    });
    if (byAddress.length === 1) return byAddress[0];
  }

  return null;
}

/**
 * Replace model place IDs with catalogue IDs, drop invented IDs, and use the
 * verified address. Unknown free-text stops stay as warnings in the validator.
 */
export function linkDraftToCatalogue(
  draft: AiTripDraft,
  places: VerifiedPlace[],
): AiTripDraft {
  return {
    ...draft,
    days: draft.days.map((day) => ({
      ...day,
      activities: day.activities.map((activity) => {
        const resolved = resolveVerifiedPlace(places, {
          placeId: activity.placeId,
          title: activity.title,
          address: activity.address,
        });
        if (resolved) {
          return {
            ...activity,
            placeId: resolved.placeId,
            address: resolved.address || activity.address || null,
          };
        }
        if (activity.placeId) {
          return { ...activity, placeId: null };
        }
        return activity;
      }),
    })),
  };
}

export function formatPlaceCatalogueForPrompt(
  places: VerifiedPlace[],
  limit = 10,
) {
  return places
    .slice(0, limit)
    .map((place) => {
      const details = [
        place.category,
        place.rating ? `${place.rating.toFixed(1)} stars` : "",
        place.address,
      ].filter(Boolean);
      return `- [${place.placeId}] ${place.name} | ${details.join(" | ")}`;
    })
    .join("\n");
}

const FOOD_WORDS =
  /\b(breakfast|brunch|lunch|dinner|meal|food|restaurant|cafe|coffee|snack|eat|dining)\b/i;
const PRAYER_WORDS = /\b(prayer|mosque|masjid|surau|jummah|juma'?ah)\b/i;
const ACTIVITY_WORDS =
  /\b(museum|beach|walk|tour|visit|market|park|view|island|temple|snorkel|swim|hike|jungle|shopping|mall|lagoon|cape|waterfall)\b/i;

function activityKind(
  activity: { title: string; kind?: string | null },
): "food" | "prayer" | "activity" {
  if (activity.kind === "food" || FOOD_WORDS.test(activity.title)) return "food";
  if (activity.kind === "prayer" || PRAYER_WORDS.test(activity.title)) {
    return "prayer";
  }
  return "activity";
}

function placeMatchesKind(
  place: VerifiedPlace,
  kind: "food" | "prayer" | "activity",
) {
  const category = `${place.category} ${place.name}`.toLowerCase();
  if (kind === "food") {
    return /halal|restaurant|cafe|food|eatery|bakery|coffee/.test(category);
  }
  if (kind === "prayer") {
    return /mosque|masjid|surau|musalla|prayer/.test(category);
  }
  return /museum|beach|park|market|attraction|tourist|viewpoint|temple|island|nature|mall/.test(
    category,
  );
}

/**
 * Replace generic model stops with the closest verified place of the same
 * kind. This is deliberately conservative: it never substitutes transport or
 * lodging, never reuses a place, and leaves the stop untouched when no
 * plausible match exists.
 */
export function groundDraftActivities(
  draft: AiTripDraft,
  places: VerifiedPlace[],
): AiTripDraft {
  const used = new Set<string>();
  for (const day of draft.days) {
    for (const activity of day.activities) {
      if (
        activity.placeId &&
        places.some((place) => place.placeId === activity.placeId)
      ) {
        used.add(activity.placeId);
      }
    }
  }

  const days = draft.days.map((day) => ({
    ...day,
    activities: day.activities.map((activity) => {
      if (
        activity.kind === "transport" ||
        activity.kind === "lodging" ||
        resolveVerifiedPlace(places, activity)
      ) {
        return activity;
      }

      const kind = activityKind(activity);
      const words = normalizePlaceKey(activity.title)
        .split(" ")
        .filter((word) => word.length >= 4);

      const candidates = places
        .filter(
          (place) =>
            !used.has(place.placeId) && placeMatchesKind(place, kind),
        )
        .map((place) => {
          const text = `${place.name} ${place.category}`.toLowerCase();
          const keywordScore = words.filter((word) =>
            text.includes(word),
          ).length;
          return { place, score: keywordScore };
        })
        .filter((item) => item.score > 0)
        .sort((left, right) => right.score - left.score);

      const match = candidates[0]?.place;
      if (!match) return activity;

      used.add(match.placeId);
      return {
        ...activity,
        title: match.name,
        address: match.address,
        placeId: match.placeId,
      };
    }),
  }));

  return { ...draft, days };
}

export async function buildVerifiedPlaceCatalogue(input: {
  destination: string;
  radius?: number;
  activityLimit?: number;
}): Promise<PlaceCatalogue> {
  try {
    const center = await geocodeAddress(input.destination);
    const [activities, halal, mosques] = await Promise.all([
      findNearbyActivities(
        center.latitude,
        center.longitude,
        input.radius ?? 8_000,
        { limit: input.activityLimit ?? 8 },
      ).catch(() => [] as NearbyPlace[]),
      findNearbyHalal(
        center.latitude,
        center.longitude,
        input.radius ?? 8_000,
      ).catch(() => [] as NearbyPlace[]),
      findNearbyMosques(
        center.latitude,
        center.longitude,
        input.radius ?? 8_000,
      ).catch(() => [] as NearbyPlace[]),
    ]);

    const places = mergeVerifiedPlaces([
      activities.map((place) =>
        verifiedPlaceFromNearby(place, {
          category: place.category ?? "Activity",
          verificationSource: "places-nearby",
        }),
      ),
      halal.map((place) =>
        verifiedPlaceFromNearby(place, {
          category: "Halal food",
          // A keyword search is a lead, never a certification.
          halalStatus: "reported",
          verificationSource: "places-search:halal-keyword",
        }),
      ),
      mosques.map((place) =>
        verifiedPlaceFromNearby(place, {
          category: "Mosque",
          verificationSource: "places-nearby:mosque",
        }),
      ),
    ]);

    return {
      center: { latitude: center.latitude, longitude: center.longitude },
      places,
      byPlaceId: new Map(places.map((place) => [place.placeId, place])),
    };
  } catch (error) {
    console.error(
      "Verified place catalogue failed:",
      error instanceof Error ? error.message : error,
    );
    return { center: null, places: [], byPlaceId: new Map() };
  }
}
