import assert from "node:assert/strict";
import { test } from "node:test";
import type { AiTripDraft } from "../lib/ai-schemas.js";
import type { PrayerRow } from "../lib/ai-prayer.js";
import type { VerifiedPlace } from "../lib/place-catalogue.js";
import { validateItinerary } from "../lib/itinerary-validator.js";

const museum: VerifiedPlace = {
  placeId: "museum",
  name: "Hat Yai Museum",
  address: "1 Museum Road, Hat Yai",
  location: { lat: 7.01, lng: 100.5 },
  category: "Museum",
  halalStatus: "unknown",
  openingPeriods: [
    { openDay: 2, openTime: "0900", closeDay: 2, closeTime: "1700" },
    { openDay: 3, openTime: "0900", closeDay: 3, closeTime: "1700" },
    { openDay: 5, openTime: "0900", closeDay: 5, closeTime: "1700" },
  ],
};

const cafe: VerifiedPlace = {
  placeId: "cafe",
  name: "Nasi Lemak Corner",
  address: "12 Jalan Food, Hat Yai",
  location: { lat: 7.0, lng: 100.4 },
  category: "Halal food",
  halalStatus: "reported",
  verificationSource: "keyword",
};

const rows: PrayerRow[] = [
  {
    date: "2026-12-08",
    timings: {
      Fajr: "05:10",
      Dhuhr: "12:15",
      Asr: "15:30",
      Maghrib: "18:00",
      Isha: "19:10",
    },
  },
  {
    date: "2026-12-09",
    timings: {
      Fajr: "05:10",
      Dhuhr: "12:15",
      Asr: "15:30",
      Maghrib: "18:00",
      Isha: "19:10",
    },
  },
  {
    date: "2026-12-11",
    timings: {
      Fajr: "05:12",
      Dhuhr: "12:18",
      Asr: "15:32",
      Maghrib: "18:02",
      Isha: "19:12",
    },
  },
];

function draft(day: {
  date: string;
  activities: Array<{
    title: string;
    startTime: string;
    endTime: string;
    placeId?: string;
    kind?: string;
  }>;
}): AiTripDraft {
  return {
    title: "Validator trip",
    description: "A test trip.",
    destinationCity: "Hat Yai, Thailand",
    currency: "THB",
    timeZone: "Asia/Bangkok",
    startDate: day.date,
    endDate: day.date,
    dateSuggestions: [
      { startDate: day.date, endDate: day.date, reason: "Test dates." },
    ],
    days: [
      {
        date: day.date,
        activities: day.activities.map((activity) => ({
          ...activity,
          description: null,
          address: "Test address",
          placeId: activity.placeId ?? null,
          kind: (activity.kind ?? "activity") as never,
        })),
      },
    ],
    prayerNotes: null,
    halalNotes: null,
  };
}

const noTravel = async () => ({ durationSeconds: 0 });

test("a normal day passes", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "11:00", placeId: "museum" },
        { title: "Lunch", startTime: "12:45", endTime: "13:45", placeId: "cafe", kind: "food" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [museum, cafe],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.equal(report.valid, true);
  assert.equal(report.errors.length, 0);
});

test("overlapping activities are an error", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "11:00", placeId: "museum" },
        { title: "Lunch", startTime: "10:30", endTime: "12:00", placeId: "cafe", kind: "food" },
      ],
    }),
    places: [museum, cafe],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.errors.some((issue) => issue.code === "ACTIVITY_OVERLAP"));
});

test("an impossible travel gap is an error", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "10:00", placeId: "museum" },
        { title: "Lunch", startTime: "10:15", endTime: "11:15", placeId: "cafe", kind: "food" },
      ],
    }),
    places: [museum, cafe],
    prayerRows: rows,
    travel: async () => ({ durationSeconds: 90 * 60 }),
  });
  assert.ok(
    report.errors.some((issue) => issue.code === "TRAVEL_TIME_CONFLICT"),
  );
});

test("a tight but possible travel gap is a warning", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "10:00", placeId: "museum" },
        { title: "Lunch", startTime: "10:20", endTime: "11:20", placeId: "cafe", kind: "food" },
      ],
    }),
    places: [museum, cafe],
    prayerRows: rows,
    travel: async () => ({ durationSeconds: 15 * 60 }),
  });
  assert.equal(
    report.errors.some((issue) => issue.code === "TRAVEL_TIME_CONFLICT"),
    false,
  );
  assert.ok(
    report.warnings.some((issue) => issue.code === "TRAVEL_TIME_CONFLICT"),
  );
});

test("Friday without Jummah is an error", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-11",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "11:00", placeId: "museum" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.errors.some((issue) => issue.code === "JUMMAH_CONFLICT"));
});

test("an activity over prayer time is a warning", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "12:05", endTime: "13:05", placeId: "museum" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.warnings.some((issue) => issue.code === "PRAYER_CONFLICT"));
});

test("an unknown place ID is an error", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Made-up place", startTime: "09:00", endTime: "10:00", placeId: "does-not-exist" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.errors.some((issue) => issue.code === "PLACE_NOT_VERIFIED"));
});

test("free-text stops without a place ID are warnings", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Some local stall", startTime: "09:00", endTime: "10:00", kind: "food" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.warnings.some((issue) => issue.code === "PLACE_NOT_VERIFIED"));
  assert.equal(report.valid, true);
});

test("opening hours violations are warnings", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "07:00", endTime: "08:00", placeId: "museum" },
        { title: "Return flight", startTime: "16:00", endTime: "18:00", kind: "transport" },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(
    report.warnings.some((issue) => issue.code === "OUTSIDE_OPENING_HOURS"),
  );
});

test("a missing return journey is a warning", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Museum", startTime: "09:00", endTime: "11:00", placeId: "museum" },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(
    report.warnings.some((issue) => issue.code === "MISSING_RETURN_JOURNEY"),
  );
});

test("a draft with places but no verified stops is an error", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        {
          title: "Somewhere generic",
          startTime: "09:00",
          endTime: "10:00",
          kind: "activity",
        },
        {
          title: "Return flight",
          startTime: "16:00",
          endTime: "18:00",
          kind: "transport",
        },
      ],
    }),
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(
    report.errors.some(
      (issue) =>
        issue.code === "PLACE_NOT_VERIFIED" &&
        /None of the activities/.test(issue.message),
    ),
  );
});

test("missing days in the trip range are errors", async () => {
  const base = draft({
    date: "2026-12-08",
    activities: [
      { title: "Museum", startTime: "09:00", endTime: "10:00", placeId: "museum" },
    ],
  });
  base.endDate = "2026-12-09";
  const report = await validateItinerary({
    draft: base,
    places: [museum],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.errors.some((issue) => issue.code === "INVALID_DATE"));
});

test("invalid times and dates are errors", async () => {
  const report = await validateItinerary({
    draft: draft({
      date: "2026-12-08",
      activities: [
        { title: "Bad time", startTime: "10:00", endTime: "09:00", kind: "transport" },
      ],
    }),
    places: [],
    prayerRows: rows,
    travel: noTravel,
  });
  assert.ok(report.errors.some((issue) => issue.code === "INVALID_TIME"));
});
