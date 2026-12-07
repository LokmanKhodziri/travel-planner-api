import {
  CACHE_TTL_MS,
  cached,
  fetchWithTimeout,
  roundCoord,
} from "../lib/ttl-cache.js";
import type { NearbyPlace, PlaceSuggestion } from "./places.js";

const GEOAPIFY_BASE_URL = "https://api.geoapify.com";
const PLACES_CACHE_PREFIX = "geoapify:places";
const AUTOCOMPLETE_CACHE_PREFIX = "geoapify:autocomplete";

const MOSQUE_CATEGORIES = [
  "religion.place_of_worship.islam",
  "tourism.sights.place_of_worship.mosque",
];

const HALAL_CATEGORIES = ["halal", "halal.only"];

const BASE_ACTIVITY_CATEGORIES = [
  "tourism.attraction",
  "tourism.sights",
  "entertainment.museum",
  "leisure.park",
  "commercial.shopping_mall",
  "commercial.marketplace",
  "catering.fast_food",
];

const EXTENDED_ACTIVITY_CATEGORIES = [
  "entertainment.culture.gallery",
  "entertainment.zoo",
  "entertainment.aquarium",
  "entertainment.theme_park",
];

const CATEGORY_LABELS: Record<string, string> = {
  "tourism.attraction": "Attraction",
  "tourism.sights": "Landmark",
  "entertainment.museum": "Museum",
  "leisure.park": "Park",
  "commercial.shopping_mall": "Shopping",
  "commercial.marketplace": "Local market",
  "catering.fast_food": "Food",
  "catering.cafe": "Cafe",
  "entertainment.culture.gallery": "Gallery",
  "entertainment.zoo": "Zoo",
  "entertainment.aquarium": "Aquarium",
  "entertainment.theme_park": "Theme park",
  "religion.place_of_worship.islam": "Mosque",
  "tourism.sights.place_of_worship.mosque": "Mosque",
  halal: "Halal",
  "halal.only": "Halal",
};

interface GeoapifyPlaceProperties {
  place_id?: string;
  name?: string;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  lat?: number;
  lon?: number;
  categories?: string[];
  distance?: number;
}

interface GeoapifyPlaceFeature {
  properties?: GeoapifyPlaceProperties;
  geometry?: { coordinates?: [number, number] };
}

interface GeoapifyPlacesResponse {
  features?: GeoapifyPlaceFeature[];
  error?: string;
  message?: string;
}

interface GeoapifyGeocodeResult extends GeoapifyPlaceProperties {
  country?: string;
  result_type?: string;
}

interface GeoapifyGeocodeResponse {
  results?: GeoapifyGeocodeResult[];
  error?: string;
  message?: string;
}

function getApiKey() {
  const key = process.env.GEOAPIFY_API_KEY;
  if (!key) throw new Error("Geoapify API key is not configured");
  return key;
}

function categoryLabel(categories: string[] | undefined, fallback: string) {
  if (!categories?.length) return fallback;

  for (const category of categories) {
    const exact = CATEGORY_LABELS[category];
    if (exact) return exact;
  }

  for (const category of categories) {
    const match = Object.entries(CATEGORY_LABELS).find(([key]) =>
      category.startsWith(`${key}.`),
    );
    if (match) return match[1];
  }

  return fallback;
}

function formatDistance(meters: number | undefined) {
  if (meters == null || !Number.isFinite(meters)) return null;
  if (meters < 950) return `${Math.round(meters)} m away`;
  return `${(meters / 1000).toFixed(1)} km away`;
}

function buildAbout(
  properties: GeoapifyPlaceProperties,
  fallbackCategory: string,
) {
  const category =
    fallbackCategory === "Mosque" || fallbackCategory === "Halal"
      ? fallbackCategory
      : categoryLabel(properties.categories, fallbackCategory);
  const normalizedCategory = category.toLowerCase();
  const distance = formatDistance(properties.distance);

  if (normalizedCategory === "mosque") {
    return `A mosque near this trip location${distance ? `, ${distance}` : ""}. Data from OpenStreetMap.`;
  }

  if (normalizedCategory === "halal") {
    return `A halal-tagged place from OpenStreetMap${distance ? `, ${distance}` : ""}. Confirm with the venue before visiting.`;
  }

  if (
    normalizedCategory === "local special" ||
    normalizedCategory === "local market"
  ) {
    return `A local market or street-food spot from OpenStreetMap${distance ? `, ${distance}` : ""}.`;
  }

  return `A nearby ${normalizedCategory} option from OpenStreetMap${distance ? `, ${distance}` : ""}.`;
}

function buildNearbyPlace(
  feature: GeoapifyPlaceFeature,
  fallbackCategory: string,
): NearbyPlace | null {
  const properties = feature.properties;
  const coordinates = feature.geometry?.coordinates;
  const latitude = properties?.lat ?? coordinates?.[1];
  const longitude = properties?.lon ?? coordinates?.[0];

  if (
    latitude == null ||
    longitude == null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null;
  }

  const category =
    fallbackCategory === "Mosque" || fallbackCategory === "Halal"
      ? fallbackCategory
      : categoryLabel(properties?.categories, fallbackCategory);
  const fallbackName =
    fallbackCategory === "Mosque" || fallbackCategory === "Halal"
      ? category
      : properties?.address_line1?.trim() || category;

  return {
    id:
      properties?.place_id ??
      `geoapify:${latitude.toFixed(5)}:${longitude.toFixed(5)}`,
    name: properties?.name?.trim() || fallbackName,
    address:
      properties?.formatted ??
      [properties?.address_line1, properties?.address_line2]
        .filter(Boolean)
        .join(", "),
    latitude,
    longitude,
    category,
    about: buildAbout(properties ?? {}, fallbackCategory),
    distanceMeters: properties?.distance,
  };
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetchWithTimeout(url, 15_000, init);
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    message?: string;
  };

  if (!response.ok) {
    throw new Error(
      data.message ?? data.error ?? `Geoapify request failed (${response.status})`,
    );
  }

  return data;
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return fetchJson<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function fetchNearbyPlaces(options: {
  latitude: number;
  longitude: number;
  radius: number;
  categories: string[];
  limit: number;
  fallbackCategory: string;
  cacheKey: string;
}) {
  const { latitude, longitude, radius, categories, limit, fallbackCategory } =
    options;
  const apiKey = getApiKey();

  const cacheKey = [
    PLACES_CACHE_PREFIX,
    options.cacheKey,
    categories.join(","),
    String(limit),
    roundCoord(latitude),
    roundCoord(longitude),
    String(radius),
  ].join(":");

  return cached(cacheKey, CACHE_TTL_MS.places, async () => {
    const params = new URLSearchParams({
      categories: categories.join(","),
      filter: `circle:${longitude},${latitude},${radius}`,
      bias: `proximity:${longitude},${latitude}`,
      limit: String(limit),
      lang: "en",
      apiKey,
    });

    const data = await fetchJson<GeoapifyPlacesResponse>(
      `${GEOAPIFY_BASE_URL}/v2/places?${params.toString()}`,
    );

    const seen = new Set<string>();
    return (data.features ?? [])
      .map((feature) => buildNearbyPlace(feature, fallbackCategory))
      .filter((place): place is NearbyPlace => {
        if (place === null) return false;
        const key = `${place.name.toLowerCase()}|${place.latitude.toFixed(5)}|${place.longitude.toFixed(5)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  });
}

export async function searchPlacesGeoapify(
  input: string,
): Promise<PlaceSuggestion[]> {
  const apiKey = getApiKey();
  const normalized = input.trim().toLowerCase();

  return cached(
    `${AUTOCOMPLETE_CACHE_PREFIX}:${normalized}`,
    CACHE_TTL_MS.autocomplete,
    async () => {
      const params = new URLSearchParams({
        text: input.trim(),
        limit: "6",
        lang: "en",
        format: "json",
        apiKey,
      });

      const data = await fetchJson<GeoapifyGeocodeResponse>(
        `${GEOAPIFY_BASE_URL}/v1/geocode/autocomplete?${params.toString()}`,
      );

      return (data.results ?? [])
        .map((result) => ({
          id:
            result.place_id ??
            `${result.lat?.toFixed(5)}:${result.lon?.toFixed(5)}`,
          description:
            result.formatted ??
            result.name ??
            result.address_line1 ??
            "Unknown place",
        }))
        .filter((suggestion) => suggestion.description !== "Unknown place");
    },
  );
}

export async function findNearbyMosquesGeoapify(
  latitude: number,
  longitude: number,
  radius = 5000,
): Promise<NearbyPlace[]> {
  const results = await fetchNearbyPlaces({
    latitude,
    longitude,
    radius,
    categories: MOSQUE_CATEGORIES,
    limit: 20,
    fallbackCategory: "Mosque",
    cacheKey: "mosques",
  });

  if (results.length === 0 && radius < 25000) {
    return fetchNearbyPlaces({
      latitude,
      longitude,
      radius: 25000,
      categories: MOSQUE_CATEGORIES,
      limit: 20,
      fallbackCategory: "Mosque",
      cacheKey: "mosques",
    });
  }

  return results;
}

export async function findNearbyHalalGeoapify(
  latitude: number,
  longitude: number,
  radius = 5000,
): Promise<NearbyPlace[]> {
  const results = await fetchNearbyPlaces({
    latitude,
    longitude,
    radius,
    categories: HALAL_CATEGORIES,
    limit: 20,
    fallbackCategory: "Halal",
    cacheKey: "halal",
  });

  if (results.length === 0 && radius < 25000) {
    return fetchNearbyPlaces({
      latitude,
      longitude,
      radius: 25000,
      categories: HALAL_CATEGORIES,
      limit: 20,
      fallbackCategory: "Halal",
      cacheKey: "halal",
    });
  }

  return results;
}

export async function findNearbyActivitiesGeoapify(
  latitude: number,
  longitude: number,
  radius = 5000,
  options: { excludeIds?: string[]; limit?: number; extended?: boolean } = {},
): Promise<NearbyPlace[]> {
  const categories = options.extended
    ? [...BASE_ACTIVITY_CATEGORIES, ...EXTENDED_ACTIVITY_CATEGORIES]
    : BASE_ACTIVITY_CATEGORIES;

  const places = await fetchNearbyPlaces({
    latitude,
    longitude,
    radius,
    categories,
    // 20 results is 1 Geoapify credit; the UI only shows 12.
    limit: 20,
    fallbackCategory: "Attraction",
    cacheKey: `activities:${options.extended ? "extended" : "base"}`,
  });

  const excluded = new Set(options.excludeIds ?? []);
  const seen = new Set<string>();

  return places
    .filter((place) => {
      if (excluded.has(place.id) || seen.has(place.id)) return false;
      seen.add(place.id);
      return true;
    })
    .sort((left, right) => {
      const leftDistance = left.distanceMeters ?? Number.POSITIVE_INFINITY;
      const rightDistance = right.distanceMeters ?? Number.POSITIVE_INFINITY;
      return leftDistance - rightDistance;
    })
    .slice(0, options.limit ?? 12);
}

async function fetchPlacesAlongRoute(options: {
  coordinates: Array<[number, number]>;
  buffer: number;
  categories: string[];
  limit: number;
  fallbackCategory: string;
  cacheKey: string;
}) {
  const apiKey = getApiKey();
  const { coordinates, buffer, categories, limit, fallbackCategory } = options;
  const routeKey = coordinates
    .map(
      ([longitude, latitude]) =>
        `${roundCoord(longitude, 4)},${roundCoord(latitude, 4)}`,
    )
    .join("|");
  const cacheKey = [
    PLACES_CACHE_PREFIX,
    "route",
    options.cacheKey,
    categories.join(","),
    String(buffer),
    String(limit),
    routeKey,
  ].join(":");

  return cached(cacheKey, CACHE_TTL_MS.places, async () => {
    const data = await postJson<GeoapifyPlacesResponse>(
      `${GEOAPIFY_BASE_URL}/v2/places?apiKey=${encodeURIComponent(apiKey)}`,
      {
        categories,
        filter: {
          type: "polyline",
          geometry: {
            type: "LineString",
            coordinates,
          },
          buffer,
        },
        limit,
        lang: "en",
      },
    );

    const seen = new Set<string>();
    return (data.features ?? [])
      .map((feature) => buildNearbyPlace(feature, fallbackCategory))
      .filter((place): place is NearbyPlace => {
        if (place === null) return false;
        const key = `${place.name.toLowerCase()}|${place.latitude.toFixed(5)}|${place.longitude.toFixed(5)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  });
}

export function findMosquesAlongRouteGeoapify(
  coordinates: Array<[number, number]>,
  buffer = 500,
) {
  return fetchPlacesAlongRoute({
    coordinates,
    buffer,
    categories: MOSQUE_CATEGORIES,
    limit: 20,
    fallbackCategory: "Mosque",
    cacheKey: "mosques",
  });
}

export function findHalalAlongRouteGeoapify(
  coordinates: Array<[number, number]>,
  buffer = 500,
) {
  return fetchPlacesAlongRoute({
    coordinates,
    buffer,
    categories: HALAL_CATEGORIES,
    limit: 20,
    fallbackCategory: "Halal",
    cacheKey: "halal",
  });
}

export function findActivitiesAlongRouteGeoapify(
  coordinates: Array<[number, number]>,
  buffer = 500,
) {
  return fetchPlacesAlongRoute({
    coordinates,
    buffer,
    categories: BASE_ACTIVITY_CATEGORIES,
    // Keep route lookups at 1 credit.
    limit: 20,
    fallbackCategory: "Attraction",
    cacheKey: "activities",
  });
}

export async function reverseGeocodeGeoapify(
  latitude: number,
  longitude: number,
) {
  const apiKey = getApiKey();
  const cacheKey = `geoapify:geocode:reverse:${roundCoord(latitude, 4)}:${roundCoord(longitude, 4)}`;

  return cached(cacheKey, CACHE_TTL_MS.geocode, async () => {
    const params = new URLSearchParams({
      lat: String(latitude),
      lon: String(longitude),
      lang: "en",
      format: "json",
      apiKey,
    });

    const data = await fetchJson<GeoapifyGeocodeResponse>(
      `${GEOAPIFY_BASE_URL}/v1/geocode/reverse?${params.toString()}`,
    );

    const result = data.results?.[0];
    return {
      county: result?.country ?? "",
      formattedAddress: result?.formatted ?? "",
    };
  });
}

export async function getTripCoverImage(latitude: number, longitude: number) {
  const apiKey = getApiKey();
  const cacheKey = `geoapify:staticmap:${roundCoord(longitude, 4)}:${roundCoord(latitude, 4)}`;

  return cached(cacheKey, CACHE_TTL_MS.tripCover, async () => {
    const params = new URLSearchParams({
      style: "osm-bright",
      width: "900",
      height: "420",
      center: `lonlat:${longitude},${latitude}`,
      zoom: "12",
      format: "jpeg",
      marker: `lonlat:${longitude},${latitude};type=circle;color:#2563eb;size:36`,
      apiKey,
    });

    const response = await fetchWithTimeout(
      `${GEOAPIFY_BASE_URL}/v1/staticmap?${params.toString()}`,
      15_000,
    );

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      const safeParams = new URLSearchParams(params);
      safeParams.set("apiKey", "***");
      const safeUrl = `${GEOAPIFY_BASE_URL}/v1/staticmap?${safeParams.toString()}`;
      throw new Error(
        `Geoapify static map failed (${response.status})${detail ? `: ${detail}` : ""} url=${safeUrl}`,
      );
    }

    return {
      data: Buffer.from(await response.arrayBuffer()).toString("base64"),
      contentType: response.headers.get("content-type") ?? "image/jpeg",
    };
  });
}

export async function geocodeAddressGeoapify(address: string) {
  const apiKey = getApiKey();
  const normalized = address.trim().toLowerCase();
  const cacheKey = `geoapify:geocode:address:${normalized}`;

  return cached(cacheKey, CACHE_TTL_MS.geocode, async () => {
    const params = new URLSearchParams({
      text: address.trim(),
      limit: "1",
      lang: "en",
      format: "json",
      apiKey,
    });

    const data = await fetchJson<GeoapifyGeocodeResponse>(
      `${GEOAPIFY_BASE_URL}/v1/geocode/search?${params.toString()}`,
    );

    const result = data.results?.[0];
    if (result?.lat == null || result?.lon == null) {
      throw new Error(`No results for address: ${address}`);
    }

    return {
      latitude: result.lat,
      longitude: result.lon,
      placeId: result.place_id ?? null,
      placeName: result.name ?? result.address_line1 ?? null,
      formattedAddress: result.formatted ?? null,
    };
  });
}

interface GeoapifyPlaceDetailsResponse {
  features?: Array<{
    properties?: {
      name?: string;
      formatted?: string;
      details?: {
        image?: string;
        wiki_and_media?: {
          image?: string;
          image_url?: string;
          wikidata_id?: string;
          wikipedia_id?: string;
        };
      };
    };
  }>;
}

interface WikipediaImageResponse {
  query?: {
    pages?: Record<
      string,
      {
        title: string;
        index?: number;
        fullurl?: string;
        original?: { source: string };
        thumbnail?: { source: string };
      }
    >;
  };
}

async function wikipediaPlaceImage(query: string) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: query,
    gsrlimit: "5",
    prop: "pageimages|info",
    inprop: "url",
    piprop: "original",
    origin: "*",
  });

  try {
    const response = await fetchWithTimeout(
      `https://en.wikipedia.org/w/api.php?${params.toString()}`,
      12_000,
    );
    if (!response.ok) return null;

    const data = (await response.json()) as WikipediaImageResponse;
    const pages = Object.values(data.query?.pages ?? {}).sort(
      (left, right) => (left.index ?? 99) - (right.index ?? 99),
    );

    for (const page of pages) {
      const imageUrl = page.original?.source ?? page.thumbnail?.source;
      if (!imageUrl) continue;
      return {
        imageUrl,
        imageCredit: `Wikipedia · ${page.title}`,
        imageCreditUrl:
          page.fullurl ??
          `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
      };
    }
  } catch (error) {
    console.warn("Wikipedia image lookup failed:", error);
  }

  return null;
}

export interface DestinationPhotoResult {
  imageUrl: string | null;
  imageCredit: string | null;
  imageCreditUrl: string | null;
  latitude: number;
  longitude: number;
  placeName: string | null;
  formattedAddress: string | null;
  source: "geoapify" | "wikipedia" | null;
}

export async function findDestinationPhoto(
  query: string,
): Promise<DestinationPhotoResult> {
  const normalized = query.trim().toLowerCase();
  const cacheKey = `geoapify:place-photo:${normalized}`;

  return cached(cacheKey, CACHE_TTL_MS.places, async () => {
    const geocoded = await geocodeAddressGeoapify(query);
    const apiKey = getApiKey();

    let imageUrl: string | null = null;
    let imageCredit: string | null = null;
    let imageCreditUrl: string | null = null;
    let source: "geoapify" | "wikipedia" | null = null;
    let placeName = geocoded.placeName;

    if (geocoded.placeId) {
      try {
        const params = new URLSearchParams({
          id: geocoded.placeId,
          features: "details",
          lang: "en",
          apiKey,
        });
        const details = await fetchJson<GeoapifyPlaceDetailsResponse>(
          `${GEOAPIFY_BASE_URL}/v2/place-details?${params.toString()}`,
        );
        const properties = details.features?.[0]?.properties;
        placeName = properties?.name ?? placeName;
        const media = properties?.details?.wiki_and_media;
        imageUrl =
          media?.image ??
          media?.image_url ??
          properties?.details?.image ??
          null;

        if (imageUrl) {
          source = "geoapify";
          imageCredit = "Wikimedia Commons";
          imageCreditUrl = imageUrl;
        }
      } catch (error) {
        console.warn("Geoapify place details failed:", error);
      }
    }

    if (!imageUrl) {
      const wiki = await wikipediaPlaceImage(query);
      if (wiki) {
        imageUrl = wiki.imageUrl;
        imageCredit = wiki.imageCredit;
        imageCreditUrl = wiki.imageCreditUrl;
        source = "wikipedia";
      }
    }

    return {
      imageUrl,
      imageCredit,
      imageCreditUrl,
      latitude: geocoded.latitude,
      longitude: geocoded.longitude,
      placeName,
      formattedAddress: geocoded.formattedAddress,
      source,
    };
  });
}

export type GeoapifyTravelMode = "drive" | "walk" | "transit";

export async function getGeoapifyTravelEstimate(
  origin: { latitude: number; longitude: number },
  destination: { latitude: number; longitude: number },
  mode: GeoapifyTravelMode,
) {
  const apiKey = getApiKey();
  const cacheKey = [
    "geoapify:travel",
    mode,
    roundCoord(origin.latitude, 4),
    roundCoord(origin.longitude, 4),
    roundCoord(destination.latitude, 4),
    roundCoord(destination.longitude, 4),
  ].join(":");

  return cached(cacheKey, CACHE_TTL_MS.travel, async () => {
    const params = new URLSearchParams({
      waypoints: `${origin.latitude},${origin.longitude}|${destination.latitude},${destination.longitude}`,
      mode,
      format: "json",
      units: "metric",
      apiKey,
    });

    const data = await fetchJson<{
      results?: Array<{ distance?: number; time?: number; distance_units?: string }>;
      error?: string;
      message?: string;
    }>(`${GEOAPIFY_BASE_URL}/v1/routing?${params.toString()}`);

    const result = data.results?.[0];
    if (
      result?.distance == null ||
      result.time == null ||
      !Number.isFinite(result.distance) ||
      !Number.isFinite(result.time)
    ) {
      throw new Error("Travel estimate unavailable");
    }

    const durationSeconds = Math.round(result.time);
    const minutes = Math.max(1, Math.round(durationSeconds / 60));
    const durationText =
      minutes >= 60
        ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
        : `${minutes} min`;

    return {
      distanceText:
        result.distance < 1000
          ? `${Math.round(result.distance)} m`
          : `${(result.distance / 1000).toFixed(1)} km`,
      distanceMeters: result.distance,
      durationText,
      durationSeconds,
    };
  });
}
