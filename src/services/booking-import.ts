/**
 * Deterministic booking-confirmation parser.
 *
 * The goal is not to understand every airline or hotel email. It is to find
 * the date/time anchors a confirmation always contains, keep the human title
 * around them, and let the traveller review the result before anything is
 * written to the itinerary.
 */

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MONTH_PATTERN =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

export type BookingKind = "flight" | "hotel" | "train" | "activity";

export interface ParsedBooking {
  title: string;
  start: Date;
  end: Date;
  address?: string;
  notes?: string;
  kind: BookingKind;
  /** The confirmation line this stop was derived from. */
  source: string;
}

export interface BookingParseOptions {
  /** Year used when a confirmation omits it, usually the trip year. */
  defaultYear?: number;
  /** `Date#getTimezoneOffset()` from the traveller's browser. */
  timezoneOffsetMinutes?: number;
  tripStart?: Date;
  tripEnd?: Date;
  limit?: number;
}

export interface BookingParseResult {
  items: ParsedBooking[];
  /** Date-anchored stops that fell outside the trip window. */
  skippedOutside: number;
}

interface DateMatch {
  year: number;
  month: number;
  day: number;
  index: number;
  length: number;
}

interface TimeMatch {
  minutes: number;
  index: number;
  length: number;
}

function monthFromName(value: string) {
  return MONTHS[value.slice(0, 3).toLowerCase()] ?? 0;
}

function normalizeYear(value: number | undefined, fallback: number) {
  if (value == null) return fallback;
  if (value >= 100) return value;
  return value < 70 ? 2000 + value : 1900 + value;
}

function validDate(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function collectDates(line: string, defaultYear: number): DateMatch[] {
  const found: DateMatch[] = [];

  const push = (year: number, month: number, day: number, index: number, length: number) => {
    if (!validDate(year, month, day)) return;
    if (
      found.some(
        (match) =>
          index < match.index + match.length && match.index < index + length,
      )
    ) {
      return;
    }
    found.push({ year, month, day, index, length });
  };

  // 2026-12-10
  for (const match of line.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) {
    push(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      match.index ?? 0,
      match[0].length,
    );
  }

  // 10/12/2026, 10.12.2026, 12/10/26
  for (const match of line.matchAll(
    /\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})\b/g,
  )) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = normalizeYear(Number(match[3]), defaultYear);
    // Prefer day/month. If only one number can be a month, use that.
    const day = first > 12 ? first : second > 12 ? second : first;
    const month = first > 12 ? second : second > 12 ? first : second;
    push(year, month, day, match.index ?? 0, match[0].length);
  }

  // 10 Dec 2026, 10th December
  for (const match of line.matchAll(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?,?\\s*(\\d{4})?\\b`, "gi"),
  )) {
    push(
      normalizeYear(match[3] ? Number(match[3]) : undefined, defaultYear),
      monthFromName(match[2]),
      Number(match[1]),
      match.index ?? 0,
      match[0].length,
    );
  }

  // Dec 10, 2026
  for (const match of line.matchAll(
    new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})?\\b`, "gi"),
  )) {
    push(
      normalizeYear(match[3] ? Number(match[3]) : undefined, defaultYear),
      monthFromName(match[1]),
      Number(match[2]),
      match.index ?? 0,
      match[0].length,
    );
  }

  return found.sort((left, right) => left.index - right.index);
}

function collectTimes(line: string): TimeMatch[] {
  const found: TimeMatch[] = [];

  const push = (hours: number, minutes: number, index: number, length: number) => {
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return;
    found.push({ minutes: hours * 60 + minutes, index, length });
  };

  // 09:30, 9:30 am, 14:05
  for (const match of line.matchAll(
    /(?<![\d:])(\d{1,2}):(\d{2})\s*(am|pm)?(?![\d])/gi,
  )) {
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const suffix = match[3]?.toLowerCase();
    if (suffix === "pm" && hours < 12) hours += 12;
    if (suffix === "am" && hours === 12) hours = 0;
    push(hours, minutes, match.index ?? 0, match[0].length);
  }

  // 9 am, 7 PM
  for (const match of line.matchAll(/(?<![\d:])(\d{1,2})\s*(am|pm)(?![\d])/gi)) {
    let hours = Number(match[1]);
    if (match[2].toLowerCase() === "pm" && hours < 12) hours += 12;
    if (match[2].toLowerCase() === "am" && hours === 12) hours = 0;
    push(hours, 0, match.index ?? 0, match[0].length);
  }

  return found
    .sort((left, right) => left.index - right.index)
    .filter(
      (match, index, all) =>
        !all.some(
          (other) =>
            other !== match &&
            other.index < match.index + match.length &&
            match.index < other.index + other.length,
        ) || all.indexOf(match) === index,
    );
}

function localInstant(
  year: number,
  month: number,
  day: number,
  minutes: number,
  offsetMinutes: number,
) {
  return new Date(
    Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60) +
      offsetMinutes * 60_000,
  );
}

function localDateKey(value: Date, offsetMinutes: number) {
  return new Date(value.getTime() - offsetMinutes * 60_000)
    .toISOString()
    .slice(0, 10);
}

function detectKind(line: string): BookingKind {
  const value = line.toLowerCase();
  if (/\b(flight|airline|airport|boarding|gate)\b/.test(value)) return "flight";
  if (
    /\b(check[- ]?in|check[- ]?out|hotel|resort|inn|suites|hostel|airbnb)\b/.test(
      value,
    )
  ) {
    return "hotel";
  }
  if (/\b(train|rail|shinkansen|bus|coach|ferry|station)\b/.test(value)) {
    return "train";
  }
  return "activity";
}

function stripAnchors(
  line: string,
  dates: DateMatch[],
  times: TimeMatch[],
) {
  let result = line;
  const spans = [...dates, ...times].sort((left, right) => right.index - left.index);
  for (const span of spans) {
    result = `${result.slice(0, span.index)} ${result.slice(span.index + span.length)}`;
  }
  return result
    .replace(/\s+/g, " ")
    .replace(/^[\s|·:–—-]+|[\s|·:–—-]+$/g, "")
    .replace(/\s*\|\s*/g, " · ")
    .trim();
}

function cleanTitle(value: string) {
  return value
    .replace(/^(?:booking|reservation|confirmation|itinerary|details?)\s*[:\-–]?\s*/i, "")
    .replace(/^(?:check[- ]?in|check[- ]?out)\s*[:\-–]?\s*/i, "")
    .replace(/^(?:departure|arrival|date|time)\s*[:\-–]?\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s·,;:–—-]+|[\s·,;:–—-]+$/g, "")
    .trim();
}

function hotelTitle(
  line: string,
  kind: BookingKind,
  cleaned: string,
  context: string[],
) {
  if (kind !== "hotel") return "";
  const lower = line.toLowerCase();
  const isCheckIn = /check[- ]?in|arrival/.test(lower);
  const isCheckOut = /check[- ]?out|departure/.test(lower);
  if (!isCheckIn && !isCheckOut) return "";

  const candidates = [cleaned, ...context.map((value) => cleanTitle(value))];
  const hotelName =
    candidates.find((value) => /hotel|resort|inn|suites|hostel|airbnb/i.test(value)) ??
    candidates.find(
      (value) =>
        value.length >= 3 &&
        !/^(check[- ]?in|check[- ]?out|hotel|reservation|booking)$/i.test(value) &&
        !/^\d+$/.test(value),
    );

  const suffix = isCheckOut ? "check-out" : "check-in";
  return hotelName
    ? `${suffix[0].toUpperCase()}${suffix.slice(1)} · ${hotelName}`
    : `Hotel ${suffix}`;
}

export function parseBookingText(
  input: string,
  options: BookingParseOptions = {},
): BookingParseResult {
  const offsetMinutes = Number.isFinite(options.timezoneOffsetMinutes)
    ? Math.max(-840, Math.min(840, Math.round(options.timezoneOffsetMinutes!)))
    : 0;
  const defaultYear =
    options.defaultYear ??
    options.tripStart?.getUTCFullYear() ??
    new Date().getUTCFullYear();
  const limit = Math.max(1, Math.min(50, options.limit ?? 50));

  const normalized = input
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");

  const lines = normalized
    .split("\n")
    .map((line) => line.replace(/^[>\s]+/, "").trim())
    .filter(Boolean);

  const items: ParsedBooking[] = [];
  let skippedOutside = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const dates = collectDates(line, defaultYear);
    if (dates.length === 0) continue;

    const previous = lines[index - 1] ?? "";
    const kind = detectKind(`${line} ${previous}`);
    const context = [
      ...lines.slice(Math.max(0, index - 3), index).reverse(),
      lines[index + 1] ?? "",
    ];
    const lineTimes = collectTimes(line);

    const pushItem = (
      date: DateMatch,
      startMinutes: number,
      endMinutes: number | null,
      anchorTimes: TimeMatch[],
    ) => {
      const start = localInstant(
        date.year,
        date.month,
        date.day,
        startMinutes,
        offsetMinutes,
      );
      const end =
        endMinutes != null && endMinutes > startMinutes
          ? localInstant(date.year, date.month, date.day, endMinutes, offsetMinutes)
          : new Date(start.getTime() + 60 * 60_000);

      const cleaned = cleanTitle(stripAnchors(line, [date], anchorTimes));
      const hotel = hotelTitle(line, kind, cleaned, context);
      const fallback =
        cleanTitle(
          stripAnchors(previous, collectDates(previous, defaultYear), collectTimes(previous)),
        ) || "Imported booking";
      const title = (hotel || cleaned || fallback).slice(0, 180);

      items.push({
        title,
        start,
        end,
        kind,
        source: line.slice(0, 500),
        notes: [
          line !== title ? line : null,
          previous && previous !== line ? previous : null,
          "Imported from booking confirmation",
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 2000),
      });
    };

    for (let dateIndex = 0; dateIndex < dates.length; dateIndex += 1) {
      const date = dates[dateIndex];
      const segmentEnd = dates[dateIndex + 1]?.index ?? line.length;
      const segment = line.slice(date.index + date.length, segmentEnd);
      const segmentTimes = collectTimes(segment).map((time) => ({
        ...time,
        index: time.index + date.index + date.length,
      }));

      if (segmentTimes.length === 0) {
        // A date-only line is still useful for hotels, flights and trains.
        const signal = /check[- ]?in|check[- ]?out|flight|hotel|train|boarding|reservation/i.test(
          line,
        );
        if (!signal) continue;
        pushItem(date, 9 * 60, null, []);
        continue;
      }

      const start = segmentTimes[0];
      const second = segmentTimes[1];
      // A second time only becomes the end when it reads as a range.
      const isRange = second && second.minutes > start.minutes;
      pushItem(date, start.minutes, isRange ? second.minutes : null, segmentTimes);
    }
  }

  const seen = new Set<string>();
  const unique: ParsedBooking[] = [];
  for (const item of items) {
    const key = `${item.title.toLowerCase()}|${item.start.toISOString()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  unique.sort((left, right) => left.start.getTime() - right.start.getTime());

  let filtered = unique;
  if (options.tripStart && options.tripEnd) {
    const startKey = localDateKey(options.tripStart, offsetMinutes);
    const endKey = localDateKey(options.tripEnd, offsetMinutes);
    filtered = unique.filter((item) => {
      const key = localDateKey(item.start, offsetMinutes);
      return key >= startKey && key <= endKey;
    });
    skippedOutside = unique.length - filtered.length;
  }

  return {
    items: filtered.slice(0, limit),
    skippedOutside,
  };
}
