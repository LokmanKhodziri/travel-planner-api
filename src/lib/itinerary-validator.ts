import type { AiTripDraft } from "./ai-schemas.js";
import type { PrayerRow } from "./ai-prayer.js";
import {
  resolveVerifiedPlace,
  type VerifiedPlace,
} from "./place-catalogue.js";

export type ItineraryIssueCode =
  | "INVALID_DATE"
  | "INVALID_TIME"
  | "ACTIVITY_OVERLAP"
  | "TRAVEL_TIME_CONFLICT"
  | "PLACE_NOT_VERIFIED"
  | "OUTSIDE_OPENING_HOURS"
  | "PRAYER_CONFLICT"
  | "JUMMAH_CONFLICT"
  | "MISSING_RETURN_JOURNEY";

export type ItineraryIssueSeverity = "error" | "warning";

export interface ItineraryIssue {
  code: ItineraryIssueCode;
  message: string;
  day?: string;
  activityTitle?: string;
  severity: ItineraryIssueSeverity;
}

export interface ItineraryValidationReport {
  valid: boolean;
  errors: ItineraryIssue[];
  warnings: ItineraryIssue[];
  stats: {
    days: number;
    activities: number;
    verified: number;
    unverified: number;
  };
}

export interface ItineraryTravelEstimate {
  durationSeconds: number;
  distanceMeters?: number;
}

export type ItineraryTravelFn = (
  from: VerifiedPlace,
  to: VerifiedPlace,
) => Promise<ItineraryTravelEstimate | null>;

export interface ValidateItineraryInput {
  draft: AiTripDraft;
  places: VerifiedPlace[];
  prayerRows: PrayerRow[];
  travel?: ItineraryTravelFn;
  bufferMinutes?: number;
  requireReturnJourney?: boolean;
}

const PRAYER_NAMES = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;

function minutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function dayOfWeek(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(value.getTime()) ? null : value.getUTCDay();
}

function isPrayer(activity: { title: string }) {
  return /\b(fajr|dhuhr|asr|maghrib|isha|jummah|juma'?ah|prayer|solat|surau)\b/i.test(
    activity.title,
  );
}

function isJummah(activity: { title: string }) {
  return /\b(jummah|juma'?ah|friday prayer)\b/i.test(activity.title);
}

function isTransport(activity: { title: string; kind?: string | null }) {
  return (
    activity.kind === "transport" ||
    /\b(drive|flight|fly|travel|transfer|train|bus|ferry|airport|depart\w*|return\w*)\b/i.test(
      activity.title,
    )
  );
}

function overlaps(start: number, end: number, from: number, to: number) {
  return start < to && end > from;
}

function minutesFromOpenTime(value: string) {
  if (!/^\d{3,4}$/.test(value)) return null;
  const padded = value.padStart(4, "0");
  const hour = Number(padded.slice(0, 2));
  const minute = Number(padded.slice(2));
  if (hour > 24 || minute > 59) return null;
  return hour * 60 + minute;
}

function isOpenAt(
  place: VerifiedPlace,
  date: string,
  startMinutes: number,
) {
  const periods = place.openingPeriods;
  if (!periods || periods.length === 0) return true;
  const day = dayOfWeek(date);
  if (day == null) return true;

  return periods.some((period) => {
    const open = minutesFromOpenTime(period.openTime);
    if (open == null) return false;
    const close = period.closeTime
      ? minutesFromOpenTime(period.closeTime)
      : 24 * 60;
    if (close == null) return false;

    if (period.openDay === day && period.closeDay === day) {
      return startMinutes >= open && startMinutes < close;
    }
    if (period.openDay === day && period.closeDay !== day) {
      return startMinutes >= open;
    }
    if (period.closeDay === day && period.openDay !== day) {
      return startMinutes < close;
    }
    return false;
  });
}

export async function validateItinerary(
  input: ValidateItineraryInput,
): Promise<ItineraryValidationReport> {
  const errors: ItineraryIssue[] = [];
  const warnings: ItineraryIssue[] = [];
  const error = (
    code: ItineraryIssueCode,
    message: string,
    extra: Partial<ItineraryIssue> = {},
  ) => errors.push({ code, message, severity: "error", ...extra });
  const warning = (
    code: ItineraryIssueCode,
    message: string,
    extra: Partial<ItineraryIssue> = {},
  ) => warnings.push({ code, message, severity: "warning", ...extra });

  const startDate = input.draft.startDate;
  const endDate = input.draft.endDate;
  const seenDates = new Set<string>();
  let activityCount = 0;
  let verifiedCount = 0;
  let placeStops = 0;
  let verifiedPlaceStops = 0;

  for (const day of input.draft.days) {
    if (day.date < startDate || day.date > endDate) {
      error(
        "INVALID_DATE",
        `Day ${day.date} is outside the trip dates ${startDate} to ${endDate}.`,
        { day: day.date },
      );
    }
    if (seenDates.has(day.date)) {
      error("INVALID_DATE", `Day ${day.date} appears more than once.`, {
        day: day.date,
      });
    }
    seenDates.add(day.date);

    const row = input.prayerRows.find((item) => item.date === day.date);
    const friday = dayOfWeek(day.date) === 5;
    const dhuhr = row ? minutes(row.timings.Dhuhr) : null;
    const jummahFrom = dhuhr != null ? dhuhr - 15 : null;
    const jummahTo = dhuhr != null ? dhuhr + 90 : null;

    const sorted = [...day.activities].sort((left, right) => {
      return (minutes(left.startTime) ?? 0) - (minutes(right.startTime) ?? 0);
    });

    let previousEnd: number | null = null;
    let hasJummah = false;

    for (const activity of sorted) {
      activityCount += 1;
      const startMinutes = minutes(activity.startTime);
      const endMinutes = minutes(activity.endTime);

      if (
        startMinutes == null ||
        endMinutes == null ||
        endMinutes <= startMinutes
      ) {
        error(
          "INVALID_TIME",
          `${activity.title} has an invalid time range (${activity.startTime}–${activity.endTime}).`,
          { day: day.date, activityTitle: activity.title },
        );
        continue;
      }

      if (previousEnd != null && startMinutes < previousEnd) {
        error(
          "ACTIVITY_OVERLAP",
          `${activity.title} overlaps the previous stop on ${day.date}.`,
          { day: day.date, activityTitle: activity.title },
        );
      }
      previousEnd = endMinutes;

      if (isJummah(activity)) hasJummah = true;

      const place = resolveVerifiedPlace(input.places, {
        placeId: activity.placeId,
        title: activity.title,
        address: activity.address,
      });
      const needsPlace = !isPrayer(activity) && !isTransport(activity);
      if (needsPlace) placeStops += 1;

      if (place) {
        verifiedCount += 1;
        if (needsPlace) verifiedPlaceStops += 1;
        if (!isOpenAt(place, day.date, startMinutes)) {
          warning(
            "OUTSIDE_OPENING_HOURS",
            `${place.name} may be closed at ${activity.startTime} on ${day.date}. Verify the opening hours.`,
            { day: day.date, activityTitle: activity.title },
          );
        }
      } else if (activity.placeId) {
        error(
          "PLACE_NOT_VERIFIED",
          `${activity.title} references a place ID that is not in the verified catalogue.`,
          { day: day.date, activityTitle: activity.title },
        );
      } else if (!isPrayer(activity) && !isTransport(activity)) {
        warning(
          "PLACE_NOT_VERIFIED",
          `${activity.title} is not linked to a verified place. Confirm the venue and location.`,
          { day: day.date, activityTitle: activity.title },
        );
      }

      if (row && !isPrayer(activity)) {
        for (const name of PRAYER_NAMES) {
          const prayerAt = minutes(row.timings[name]);
          if (prayerAt == null) continue;
          if (overlaps(startMinutes, endMinutes, prayerAt - 15, prayerAt + 30)) {
            warning(
              "PRAYER_CONFLICT",
              `${activity.title} overlaps ${name} (${row.timings[name]}). Move it or add a prayer break.`,
              { day: day.date, activityTitle: activity.title },
            );
            break;
          }
        }
      }

      if (
        friday &&
        jummahFrom != null &&
        jummahTo != null &&
        !isPrayer(activity) &&
        !isTransport(activity) &&
        overlaps(startMinutes, endMinutes, jummahFrom, jummahTo)
      ) {
        warning(
          "JUMMAH_CONFLICT",
          `${activity.title} overlaps the Friday Jummah window. Keep ${row?.timings.Dhuhr ?? "Dhuhr"} and the following hour free.`,
          { day: day.date, activityTitle: activity.title },
        );
      }
    }

    if (friday && !hasJummah) {
      error(
        "JUMMAH_CONFLICT",
        `No Jummah prayer is scheduled on Friday ${day.date}.`,
        { day: day.date },
      );
    }

    if (input.travel) {
      for (let index = 0; index < sorted.length - 1; index += 1) {
        const from = sorted[index];
        const to = sorted[index + 1];
        const fromPlace = resolveVerifiedPlace(input.places, {
          placeId: from.placeId,
          title: from.title,
          address: from.address,
        });
        const toPlace = resolveVerifiedPlace(input.places, {
          placeId: to.placeId,
          title: to.title,
          address: to.address,
        });
        if (!fromPlace || !toPlace) continue;

        const fromEnd = minutes(from.endTime);
        const toStart = minutes(to.startTime);
        if (fromEnd == null || toStart == null) continue;

        const estimate = await input.travel(fromPlace, toPlace).catch(
          () => null,
        );
        if (!estimate) continue;

        const travelMinutes = estimate.durationSeconds / 60;
        const gap = toStart - fromEnd;
        if (gap < travelMinutes) {
          error(
            "TRAVEL_TIME_CONFLICT",
            `${from.title} → ${to.title} needs about ${Math.ceil(travelMinutes)} minutes of travel, but only ${gap} minutes are free.`,
            { day: day.date, activityTitle: to.title },
          );
        } else if (gap < travelMinutes + (input.bufferMinutes ?? 10)) {
          warning(
            "TRAVEL_TIME_CONFLICT",
            `${from.title} → ${to.title} is tight: ${Math.ceil(travelMinutes)} minutes of travel in a ${gap}-minute gap.`,
            { day: day.date, activityTitle: to.title },
          );
        }
      }
    }
  }

  if (input.requireReturnJourney !== false) {
    const lastDay = input.draft.days[input.draft.days.length - 1];
    const last = lastDay
      ? [...lastDay.activities].sort((left, right) => {
          return (
            (minutes(left.startTime) ?? 0) -
            (minutes(right.startTime) ?? 0)
          );
        })[lastDay.activities.length - 1]
      : null;
    if (last && !isTransport(last)) {
      warning(
        "MISSING_RETURN_JOURNEY",
        "The last day does not end with a return or departure journey. Add the trip home.",
        { day: lastDay?.date, activityTitle: last.title },
      );
    }
  }

  const totalDays =
    Math.round(
      (new Date(`${endDate}T00:00:00Z`).getTime() -
        new Date(`${startDate}T00:00:00Z`).getTime()) /
        86_400_000,
    ) + 1;
  for (let index = 0; index < totalDays; index += 1) {
    const date = new Date(`${startDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    if (!seenDates.has(key)) {
      error("INVALID_DATE", `The plan is missing ${key}.`, { day: key });
    }
  }

  if (input.places.length > 0 && placeStops > 0 && verifiedPlaceStops === 0) {
    error(
      "PLACE_NOT_VERIFIED",
      "None of the activities use a verified place. Add a destination or regenerate so the plan can be grounded in real places.",
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      days: input.draft.days.length,
      activities: activityCount,
      verified: verifiedCount,
      unverified: activityCount - verifiedCount,
    },
  };
}
