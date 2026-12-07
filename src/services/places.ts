import {
  CACHE_TTL_MS,
  cached,
  fetchWithTimeout,
  roundCoord,
} from "../lib/ttl-cache.js";
import { googleFallbackAllowed } from "../lib/provider-guard.js";
import {
  findNearbyActivitiesGeoapify,
  findNearbyHalalGeoapify,
  findNearbyMosquesGeoapify,
  searchPlacesGeoapify,
} from "./geoapify.js";

/** Geoapify is used automatically when its key is configured. */
export function getPlacesProvider(): "geoapify" | "google" {
  return process.env.GEOAPIFY_API_KEY ? "geoapify" : "google";
}

function usesGeoapify() {
  return getPlacesProvider() === "geoapify";
}

function getGooglePlacesApiKey() {
  if (!googleFallbackAllowed()) return undefined;
  return process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY;
}

const PLACES_BASE_URL =
  "https://maps.googleapis.com/maps/api/place/nearbysearch/json";
const PLACE_DETAILS_BASE_URL =
  "https://maps.googleapis.com/maps/api/place/details/json";
const AUTOCOMPLETE_BASE_URL =
  "https://maps.googleapis.com/maps/api/place/autocomplete/json";

export interface PlaceOpeningPeriod {
  openDay: number;
  openTime: string;
  closeDay: number;
  closeTime?: string;
}

export interface PlaceOpeningHours {
  openNow?: boolean;
  weekdayText?: string[];
  periods?: PlaceOpeningPeriod[];
}

export interface NearbyPlace {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  rating?: number;
  userRatingsTotal?: number;
  openNow?: boolean;
  openingHours?: PlaceOpeningHours;
  category?: string;
  about: string;
  distanceMeters?: number;
}

export interface PlaceSuggestion {
  id: string;
  description: string;
}

function buildPlaceAbout(place: any, category?: string) {
  const parts =
    category === "Local special"
      ? [
          "A local-special pick — markets, street food, or culture unique to this area.",
        ]
      : [`A nearby ${category ? category.toLowerCase() : "place"} option for this trip location.`];

  if (typeof place.rating === "number") {
    const reviewText =
      typeof place.user_ratings_total === "number"
        ? ` from ${place.user_ratings_total} reviews`
        : "";
    parts.push(`Rated ${place.rating.toFixed(1)} on Google Maps${reviewText}.`);
  }

  if (typeof place.opening_hours?.open_now === "boolean") {
    parts.push(place.opening_hours.open_now ? "Currently open." : "Currently closed.");
  }

  if (category === "Local special" && place.opening_hours?.weekday_text?.length) {
    const today = new Date().getDay();
    const todayHours = place.opening_hours.weekday_text[today];
    if (todayHours) parts.push(`Hours today: ${todayHours}.`);
  }

  return parts.join(" ");
}

function parseOpeningHours(raw: any): PlaceOpeningHours | undefined {
  if (!raw) return undefined;

  return {
    openNow: raw.open_now,
    weekdayText: raw.weekday_text,
    periods: (raw.periods || []).map((period: any) => ({
      openDay: period.open.day,
      openTime: period.open.time,
      closeDay: period.close?.day ?? period.open.day,
      closeTime: period.close?.time,
    })),
  };
}

function buildPlaceResult(
  place: any,
  category?: string,
  openingHours?: PlaceOpeningHours,
): NearbyPlace {
  const parsedHours = openingHours ?? parseOpeningHours(place.opening_hours);

  return {
    id: place.place_id,
    name: place.name,
    address: place.vicinity || place.formatted_address || "",
    latitude: place.geometry.location.lat,
    longitude: place.geometry.location.lng,
    rating: place.rating,
    userRatingsTotal: place.user_ratings_total,
    openNow: parsedHours?.openNow,
    openingHours: parsedHours,
    category,
    about: buildPlaceAbout(place, category),
  };
}

function buildPlaceSuggestion(prediction: any): PlaceSuggestion {
  return {
    id: prediction.place_id,
    description: prediction.description,
  };
}

export async function searchPlaces(input: string): Promise<PlaceSuggestion[]> {
  if (usesGeoapify()) {
    return searchPlacesGeoapify(input);
  }

  const key = getGooglePlacesApiKey();
  if (!key) throw new Error("Google Places API key is not configured");

  const normalized = input.trim().toLowerCase();
  return cached(
    `places:autocomplete:${normalized}`,
    CACHE_TTL_MS.autocomplete,
    async () => {
      const params = new URLSearchParams({ input: input.trim(), key });
      const url = `${AUTOCOMPLETE_BASE_URL}?${params.toString()}`;
      const response = await fetchWithTimeout(url);
      if (!response.ok) throw new Error("Failed to fetch place suggestions");
      const data = await response.json();

      if (data.status !== "OK") {
        if (data.status === "ZERO_RESULTS") return [];
        const message = data.error_message
          ? `${data.status}: ${data.error_message}`
          : data.status;
        throw new Error(`Google Places API error: ${message}`);
      }

      return (data.predictions || []).map(buildPlaceSuggestion);
    },
  );
}

async function fetchNearbyPlaces(
  latitude: number,
  longitude: number,
  type: string,
  radius = 5000,
  keyword?: string,
  category?: string,
): Promise<NearbyPlace[]> {
  const key = getGooglePlacesApiKey();
  if (!key) throw new Error("Google Places API key is not configured");

  const cacheKey = [
    "places:nearby",
    type,
    keyword ?? "",
    category ?? "",
    roundCoord(latitude),
    roundCoord(longitude),
    String(radius),
  ].join(":");

  return cached(cacheKey, CACHE_TTL_MS.places, async () => {
    const params = new URLSearchParams({
      location: `${latitude},${longitude}`,
      radius: String(radius),
      type,
      key,
    });
    if (keyword) params.set("keyword", keyword);

    const url = `${PLACES_BASE_URL}?${params.toString()}`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) throw new Error("Failed to fetch nearby places");
    const data = await response.json();

    if (data.status !== "OK") {
      if (data.status === "ZERO_RESULTS") return [];
      const message = data.error_message
        ? `${data.status}: ${data.error_message}`
        : data.status;
      throw new Error(`Google Places API error: ${message}`);
    }

    return (data.results || []).map((place: any) =>
      buildPlaceResult(place, category),
    );
  });
}

async function fetchPlaceOpeningHours(
  placeId: string,
): Promise<PlaceOpeningHours | undefined> {
  const key = getGooglePlacesApiKey();
  if (!key) throw new Error("Google Places API key is not configured");

  return cached(
    `places:details:${placeId}`,
    CACHE_TTL_MS.placeDetails,
    async () => {
      const params = new URLSearchParams({
        place_id: placeId,
        fields: "opening_hours",
        key,
      });
      const url = `${PLACE_DETAILS_BASE_URL}?${params.toString()}`;
      const response = await fetchWithTimeout(url);
      if (!response.ok) throw new Error("Failed to fetch place opening hours");
      const data = await response.json();

      if (data.status !== "OK") {
        if (data.status === "NOT_FOUND") return undefined;
        const message = data.error_message
          ? `${data.status}: ${data.error_message}`
          : data.status;
        throw new Error(`Google Places API error: ${message}`);
      }

      return parseOpeningHours(data.result?.opening_hours);
    },
  );
}

async function enrichPlaceWithOpeningHours(place: NearbyPlace): Promise<NearbyPlace> {
  if (place.openingHours?.periods?.length) return place;

  try {
    const openingHours = await fetchPlaceOpeningHours(place.id);
    if (!openingHours) return place;

    return {
      ...place,
      openNow: openingHours.openNow ?? place.openNow,
      openingHours,
      about: place.about,
    };
  } catch {
    return place;
  }
}

async function enrichLocalSpecialPlaces(places: NearbyPlace[]) {
  return Promise.all(
    places.map((place) =>
      place.category === "Local special"
        ? enrichPlaceWithOpeningHours(place)
        : Promise.resolve(place),
    ),
  );
}

const BASE_ACTIVITY_SEARCHES = [
  {
    type: "tourist_attraction",
    keyword: "things to do",
    category: "Attraction",
  },
  { type: "museum", keyword: "museum", category: "Museum" },
  { type: "park", keyword: "park", category: "Park" },
  {
    type: "shopping_mall",
    keyword: "shopping",
    category: "Shopping",
  },
] as const;

const LOCAL_SPECIAL_SEARCHES = [
  {
    type: "tourist_attraction",
    keyword: "local market",
    category: "Local special",
  },
  {
    type: "tourist_attraction",
    keyword: "night market",
    category: "Local special",
  },
  {
    type: "tourist_attraction",
    keyword: "street food",
    category: "Local special",
  },
  {
    type: "point_of_interest",
    keyword: "pasar malam",
    category: "Local special",
  },
  {
    type: "tourist_attraction",
    keyword: "cultural village",
    category: "Local special",
  },
] as const;

const EXTENDED_ACTIVITY_SEARCHES = [
  { type: "art_gallery", keyword: "gallery", category: "Gallery" },
  { type: "zoo", keyword: "zoo", category: "Zoo" },
  { type: "aquarium", keyword: "aquarium", category: "Aquarium" },
  {
    type: "amusement_park",
    keyword: "theme park",
    category: "Theme park",
  },
] as const;

export interface FindNearbyActivitiesOptions {
  excludeIds?: string[];
  limit?: number;
  extended?: boolean;
}

export async function findNearbyMosques(
  latitude: number,
  longitude: number,
  radius = 5000,
): Promise<NearbyPlace[]> {
  if (usesGeoapify()) {
    return findNearbyMosquesGeoapify(latitude, longitude, radius);
  }

  const results = await fetchNearbyPlaces(
    latitude,
    longitude,
    "mosque",
    radius,
  );
  if (results.length === 0 && radius < 25000) {
    return fetchNearbyPlaces(latitude, longitude, "mosque", 25000);
  }
  return results;
}

export async function findNearbyHalal(
  latitude: number,
  longitude: number,
  radius = 5000,
): Promise<NearbyPlace[]> {
  if (usesGeoapify()) {
    return findNearbyHalalGeoapify(latitude, longitude, radius);
  }

  const results = await fetchNearbyPlaces(
    latitude,
    longitude,
    "restaurant",
    radius,
    "halal",
    "Halal restaurant",
  );
  if (results.length === 0 && radius < 25000) {
    return fetchNearbyPlaces(
      latitude,
      longitude,
      "restaurant",
      25000,
      "halal",
      "Halal restaurant",
    );
  }
  return results;
}

export async function findNearbyActivities(
  latitude: number,
  longitude: number,
  radius = 5000,
  options: FindNearbyActivitiesOptions = {},
): Promise<NearbyPlace[]> {
  if (usesGeoapify()) {
    return findNearbyActivitiesGeoapify(
      latitude,
      longitude,
      radius,
      options,
    );
  }

  const standardSearches = options.extended
    ? [...BASE_ACTIVITY_SEARCHES, ...EXTENDED_ACTIVITY_SEARCHES]
    : [...BASE_ACTIVITY_SEARCHES];

  const [standardResults, localSpecialResults] = await Promise.all([
    Promise.all(
      standardSearches.map((search) =>
        fetchNearbyPlaces(
          latitude,
          longitude,
          search.type,
          radius,
          search.keyword,
          search.category,
        ).catch(() => []),
      ),
    ),
    Promise.all(
      LOCAL_SPECIAL_SEARCHES.map((search) =>
        fetchNearbyPlaces(
          latitude,
          longitude,
          search.type,
          radius,
          search.keyword,
          search.category,
        ).catch(() => []),
      ),
    ),
  ]);

  const excluded = new Set(options.excludeIds ?? []);
  const unique = new Map<string, NearbyPlace>();
  for (const place of standardResults.flat()) {
    if (excluded.has(place.id)) continue;
    if (!unique.has(place.id)) unique.set(place.id, place);
  }
  for (const place of localSpecialResults.flat()) {
    if (excluded.has(place.id)) continue;
    if (!unique.has(place.id)) unique.set(place.id, place);
  }

  const limit = options.limit ?? 12;
  const ranked = [...unique.values()]
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .slice(0, limit);

  return enrichLocalSpecialPlaces(ranked);
}
