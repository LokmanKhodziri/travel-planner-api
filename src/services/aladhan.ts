import {
  CACHE_TTL_MS,
  cached,
  fetchWithTimeout,
  roundCoord,
} from "../lib/ttl-cache.js";

const ALADHAN_API_URL =
  process.env.ALADHAN_API_BASE ??
  process.env.ALADHAN_API_URL ??
  "https://api.aladhan.com/v1";

interface AladhanTimingResponse {
  data: {
    timings: Record<string, string>;
    date: {
      gregorian: { date: string };
      hijri: {
        date: string;
        day: string;
        month: { en: string; ar?: string; number?: number };
        year: string;
        designation?: string | { abbreviated?: string; expanded?: string };
      };
    };
    meta: { timezone: string };
  };
}

export interface PrayerTimings {
  date: string;
  timezone: string;
  hijri: {
    date: string;
    day: string;
    month: string;
    year: string;
    designation: string | null;
  };
  method: number;
  school: number;
  latitudeAdjustmentMethod: number | null;
  timings: {
    Fajr: string;
    Dhuhr: string;
    Asr: string;
    Maghrib: string;
    Isha: string;
  };
}

export interface PrayerOptions {
  method?: number;
  school?: number;
  latitudeAdjustmentMethod?: number | null;
}

const PRAYER_KEYS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;

function cleanTime(value: string): string {
  return value.split(" ")[0] ?? value;
}

/** Accepts YYYY-MM-DD and returns DD-MM-YYYY for Aladhan if needed. */
function toAladhanDate(date: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  if (parts[0].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return date;
}

export async function getPrayerTimings(
  latitude: number,
  longitude: number,
  date: string,
  options: PrayerOptions = {},
): Promise<PrayerTimings> {
  const aladhanDate = toAladhanDate(date);
  const method = options.method ?? 2;
  const school = options.school ?? 0;
  const latitudeAdjustmentMethod =
    options.latitudeAdjustmentMethod ?? null;

  const cacheKey = [
    "prayer",
    roundCoord(latitude),
    roundCoord(longitude),
    aladhanDate,
    `method${method}`,
    `school${school}`,
    `lat${latitudeAdjustmentMethod ?? "default"}`,
  ].join(":");

  return cached(cacheKey, CACHE_TTL_MS.prayer, async () => {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      method: String(method),
      school: String(school),
    });
    if (latitudeAdjustmentMethod != null) {
      params.set(
        "latitudeAdjustmentMethod",
        String(latitudeAdjustmentMethod),
      );
    }

    const response = await fetchWithTimeout(
      `${ALADHAN_API_URL}/timings/${encodeURIComponent(aladhanDate)}?${params.toString()}`,
    );
    if (!response.ok) throw new Error("Failed to fetch prayer timings");
    const data = (await response.json()) as AladhanTimingResponse;
    const timings = data.data.timings;
    const hijri = data.data.date.hijri;

    return {
      date: data.data.date.gregorian.date,
      timezone: data.data.meta.timezone,
      hijri: {
        date: hijri.date,
        day: hijri.day,
        month: hijri.month?.en ?? "",
        year: hijri.year,
        designation:
          typeof hijri.designation === "string"
            ? hijri.designation
            : (hijri.designation?.abbreviated ?? "AH"),
      },
      method,
      school,
      latitudeAdjustmentMethod,
      timings: {
        Fajr: cleanTime(timings.Fajr),
        Dhuhr: cleanTime(timings.Dhuhr),
        Asr: cleanTime(timings.Asr),
        Maghrib: cleanTime(timings.Maghrib),
        Isha: cleanTime(timings.Isha),
      },
    };
  });
}

export function listOrderedPrayers(timings: PrayerTimings["timings"]) {
  return PRAYER_KEYS.map((name) => ({ name, time: timings[name] }));
}
