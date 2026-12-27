import { CACHE_TTL_MS, cached, fetchWithTimeout } from "../lib/ttl-cache.js";
import {
  HALAL_SCREEN_VERSION,
  screenHalalIngredients,
  type HalalFlag,
  type HalalVerdict,
} from "../lib/halal-screen.js";

const OFF_SEARCH_URL = "https://search.openfoodfacts.org/search";
const OFF_PRODUCT_URL = "https://world.openfoodfacts.org/api/v3/product";
const OFF_USER_AGENT =
  process.env.OPENFOODFACTS_USER_AGENT?.trim() ||
  "MusafirGo/1.0 (https://musafirgo.vercel.app; support@musafirgo.app)";

const PAGE_SIZE = 12;

const SEARCH_FIELDS = [
  "code",
  "product_name",
  "product_name_en",
  "brands",
  "ingredients_text",
  "ingredients_text_en",
  "image_front_small_url",
  "image_front_url",
  "lang",
  "labels",
  "countries",
].join(",");

const PRODUCT_FIELDS = [
  "code",
  "product_name",
  "product_name_en",
  "brands",
  "ingredients_text",
  "ingredients_text_en",
  "image_front_small_url",
  "image_front_url",
  "labels_tags",
  "countries_tags",
].join(",");

export type HalalProductVerdict = HalalVerdict | "unknown";

/** Escape Lucene operators so a brand or product name is searched literally. */
export function escapeOpenFoodFactsQuery(query: string) {
  return query.replace(/[\+\-&|!\(\)\{\}\[\]\^~"\*\?:\/\\]/g, "\\$&");
}

export interface HalalProductSearchItem {
  code: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  imageUrlLarge: string | null;
  ingredientsText: string | null;
  ingredientsTextEnglish: string | null;
  halalLabels: string[];
  countries: string[];
  verdict: HalalProductVerdict;
  flags: HalalFlag[];
}

export interface HalalProductSearchResponse {
  query: string;
  mode: "search" | "barcode";
  count: number;
  pageSize: number;
  items: HalalProductSearchItem[];
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return [];
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function humanizeTag(value: string) {
  const stripped = value
    .trim()
    .replace(/^[a-z]{2}(?:-[a-z]{2})?:/i, "")
    .replace(/^xx:/i, "")
    .replace(/[-_]+/g, " ")
    .trim();
  if (!stripped) return value.trim();
  return stripped
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function cleanIngredients(value: unknown) {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/<[^>]*>/g, " ")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned ? cleaned.slice(0, 2600) : null;
}

export function mapOpenFoodFactsProduct(
  raw: Record<string, unknown>,
): HalalProductSearchItem | null {
  const code = String(raw.code ?? "").trim();
  if (!code) return null;

  const name =
    stringField(raw.product_name) ??
    stringField(raw.product_name_en) ??
    "";
  if (!name) return null;

  const brands = asStringArray(raw.brands)
    .map(humanizeTag)
    .filter(Boolean);
  const brand = brands.length > 0 ? brands.slice(0, 2).join(", ") : null;

  const imageUrl =
    stringField(raw.image_front_small_url) ??
    stringField(raw.image_front_thumb_url) ??
    stringField(raw.image_front_url);
  const imageUrlLarge =
    stringField(raw.image_front_url) ?? imageUrl;

  const labels = [
    ...asStringArray(raw.labels),
    ...asStringArray(raw.labels_tags),
  ].map(humanizeTag);
  const halalLabels = [
    ...new Set(labels.filter((label) => /halal/i.test(label))),
  ];

  const countries = [
    ...new Set(
      [...asStringArray(raw.countries), ...asStringArray(raw.countries_tags)]
        .map(humanizeTag)
        .filter(Boolean),
    ),
  ].slice(0, 5);

  const ingredientsText = cleanIngredients(raw.ingredients_text);
  const ingredientsTextEnglish = cleanIngredients(raw.ingredients_text_en);
  const original = ingredientsText ?? "";
  const english = ingredientsTextEnglish ?? "";
  const hasIngredients = Boolean(original || english);
  const screen = hasIngredients
    ? screenHalalIngredients([original, english])
    : null;

  return {
    code,
    name: name.slice(0, 200),
    brand,
    imageUrl,
    imageUrlLarge,
    ingredientsText,
    ingredientsTextEnglish:
      ingredientsTextEnglish &&
      ingredientsTextEnglish.toLowerCase() !== original.toLowerCase()
        ? ingredientsTextEnglish
        : null,
    halalLabels,
    countries,
    verdict: screen?.verdict ?? "unknown",
    flags: screen?.flags ?? [],
  };
}

async function fetchOffJson(url: string): Promise<Record<string, unknown> | null> {
  const response = await fetchWithTimeout(url, 12_000, {
    headers: {
      "User-Agent": OFF_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Open Food Facts request failed (${response.status})`);
  }
  return (await response.json()) as Record<string, unknown>;
}

async function lookupHalalProductBarcode(
  code: string,
): Promise<HalalProductSearchResponse> {
  return cached(
    `off:halal:product:v${HALAL_SCREEN_VERSION}:${code}`,
    CACHE_TTL_MS.halalProduct,
    async () => {
      const params = new URLSearchParams({ fields: PRODUCT_FIELDS });
      const data = await fetchOffJson(
        `${OFF_PRODUCT_URL}/${encodeURIComponent(code)}.json?${params.toString()}`,
      );
      const product = data?.product as Record<string, unknown> | undefined;
      const item =
        product && typeof product === "object"
          ? mapOpenFoodFactsProduct(product)
          : null;
      return {
        query: code,
        mode: "barcode" as const,
        count: item ? 1 : 0,
        pageSize: 1,
        items: item ? [item] : [],
      };
    },
  );
}

export async function searchHalalProducts(
  input: string,
): Promise<HalalProductSearchResponse> {
  const query = input.trim().replace(/\s+/g, " ");
  if (/^\d{8,14}$/.test(query)) return lookupHalalProductBarcode(query);

  return cached(
    `off:halal:search:v${HALAL_SCREEN_VERSION}:${query.toLowerCase()}`,
    CACHE_TTL_MS.halalSearch,
    async () => {
      const params = new URLSearchParams({
        q: escapeOpenFoodFactsQuery(query),
        page_size: String(PAGE_SIZE),
        page: "1",
        fields: SEARCH_FIELDS,
        langs: "en,ms,id,ar,fr",
      });
      const data = await fetchOffJson(
        `${OFF_SEARCH_URL}?${params.toString()}`,
      );
      const hits = Array.isArray(data?.hits)
        ? (data.hits as Array<Record<string, unknown>>)
        : [];
      const items = hits
        .map((hit) => mapOpenFoodFactsProduct(hit))
        .filter((item): item is HalalProductSearchItem => item !== null);
      const count = Number(data?.count);
      return {
        query,
        mode: "search" as const,
        count: Number.isFinite(count) ? count : items.length,
        pageSize: PAGE_SIZE,
        items,
      };
    },
  );
}
