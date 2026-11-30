import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBookingText } from "../services/booking-import.js";

test("keeps a flight title from the line above the date", () => {
  const result = parseBookingText(
    `Flight MH 123 Kuala Lumpur (KUL) → Tokyo (HND)
10 Dec 2026, 09:00 - 12:30`,
  );

  assert.equal(result.items.length, 1);
  const [flight] = result.items;
  assert.equal(flight.kind, "flight");
  assert.equal(flight.title, "Flight MH 123 Kuala Lumpur (KUL) → Tokyo (HND)");
  assert.equal(flight.start.toISOString(), "2026-12-10T09:00:00.000Z");
  assert.equal(flight.end.toISOString(), "2026-12-10T12:30:00.000Z");
});

test("creates separate hotel check-in and check-out stops with the hotel name", () => {
  const result = parseBookingText(
    `Namba Oriental Hotel
Check-in: 12 Dec 2026, 15:00
Check-out: 14 Dec 2026, 11:00`,
  );

  assert.equal(result.items.length, 2);
  assert.match(result.items[0].title, /Check-in · Namba Oriental Hotel/);
  assert.match(result.items[1].title, /Check-out · Namba Oriental Hotel/);
  assert.equal(result.items[0].start.toISOString(), "2026-12-12T15:00:00.000Z");
  assert.equal(result.items[1].start.toISOString(), "2026-12-14T11:00:00.000Z");
});

test("parses a generic date and time range into a stop", () => {
  const result = parseBookingText(
    "10 Dec 2026 09:00 - 12:00 Dotonbori food tour",
  );

  assert.equal(result.items.length, 1);
  const [item] = result.items;
  assert.equal(item.title, "Dotonbori food tour");
  assert.equal(item.kind, "activity");
  assert.equal(item.start.toISOString(), "2026-12-10T09:00:00.000Z");
  assert.equal(item.end.toISOString(), "2026-12-10T12:00:00.000Z");
});

test("understands 12-hour times and month-first dates", () => {
  const result = parseBookingText("Dec 11, 2026 · 7:30 PM · Sunset cruise");

  assert.equal(result.items.length, 1);
  const [item] = result.items;
  assert.equal(item.start.toISOString(), "2026-12-11T19:30:00.000Z");
  assert.equal(item.end.toISOString(), "2026-12-11T20:30:00.000Z");
  assert.equal(item.title, "Sunset cruise");
});

test("applies the traveller timezone offset", () => {
  const result = parseBookingText("10 Dec 2026 09:00 - 10:00 Tour", {
    timezoneOffsetMinutes: -480,
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].start.toISOString(), "2026-12-10T01:00:00.000Z");
  assert.equal(result.items[0].end.toISOString(), "2026-12-10T02:00:00.000Z");
});

test("parses slash dates with a two-digit year", () => {
  const result = parseBookingText("12/10/26 14:00 - 15:00 Museum", {
    defaultYear: 2026,
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].start.toISOString(), "2026-10-12T14:00:00.000Z");
});

test("filters stops outside the trip window", () => {
  const result = parseBookingText(
    `10 Dec 2026 09:00 - 10:00 Inside the trip
20 Dec 2026 09:00 - 10:00 Outside the trip`,
    {
      tripStart: new Date("2026-12-10T00:00:00.000Z"),
      tripEnd: new Date("2026-12-12T00:00:00.000Z"),
    },
  );

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, "Inside the trip");
  assert.equal(result.skippedOutside, 1);
});

test("deduplicates identical title and start pairs", () => {
  const result = parseBookingText(
    `10 Dec 2026 09:00 - 10:00 Museum
10 Dec 2026 09:00 - 10:00 Museum`,
  );

  assert.equal(result.items.length, 1);
});

test("returns nothing when there is no date anchor", () => {
  const result = parseBookingText("Thanks for booking with us. See you soon!");

  assert.equal(result.items.length, 0);
  assert.equal(result.skippedOutside, 0);
});
