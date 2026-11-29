import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTripCalendar } from "../lib/ics.js";

const trip = {
  id: "trip-1",
  title: "Osaka, Nara; food",
  description: "Line one\nLine two",
  startDate: new Date("2026-12-10T00:00:00.000Z"),
  endDate: new Date("2026-12-12T00:00:00.000Z"),
  destinationCity: "Osaka",
};

const activities = [
  {
    id: "activity-1",
    title: "Museum, then lunch",
    description: "Meet at 10; bring tickets",
    address: "1-2-3 Chuo, Osaka",
    startTime: new Date("2026-12-10T09:00:00.000Z"),
    endTime: new Date("2026-12-10T10:30:00.000Z"),
  },
];

test("builds a calendar with the trip and its activities", () => {
  const ics = buildTripCalendar(trip, activities, new Date("2026-11-30T00:00:00.000Z"));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /SUMMARY:Trip: Osaka\\, Nara\\; food/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261210/);
  assert.match(ics, /DTEND;VALUE=DATE:20261213/);
  assert.match(ics, /UID:activity-activity-1@musafirgo/);
  assert.match(ics, /DTSTART:20261210T090000Z/);
  assert.match(ics, /SUMMARY:Museum\\, then lunch/);
  assert.match(ics, /DESCRIPTION:Meet at 10\\; bring tickets/);
});

test("escapes newlines in descriptions", () => {
  const ics = buildTripCalendar(trip, [], new Date("2026-11-30T00:00:00.000Z"));
  assert.match(ics, /DESCRIPTION:Line one\\nLine two/);
});

test("folds long content lines at 75 octets", () => {
  const longTrip = {
    ...trip,
    description: "x".repeat(240),
  };
  const ics = buildTripCalendar(longTrip, [], new Date("2026-11-30T00:00:00.000Z"));
  const lines = ics.split("\r\n").filter(Boolean);
  for (const line of lines) {
    assert.ok(
      Buffer.byteLength(line, "utf8") <= 75,
      `line is ${Buffer.byteLength(line, "utf8")} bytes`,
    );
  }
  assert.ok(lines.some((line) => line.startsWith(" ")));
});
