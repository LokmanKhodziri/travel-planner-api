import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCalendarEvents } from "../services/calendar-import.js";

const sample = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Musafir-Go Test//EN
CALSCALE:GREGORIAN
BEGIN:VEVENT
UID:museum
DTSTAMP:20261130T000000Z
DTSTART:20261210T090000Z
DTEND:20261210T103000Z
SUMMARY:Museum
LOCATION:Osaka
DESCRIPTION:Bring tickets
END:VEVENT
BEGIN:VEVENT
UID:free-day
DTSTART;VALUE=DATE:20261211
SUMMARY:Free day
END:VEVENT
BEGIN:VEVENT
UID:no-title
DTSTART:20261212T090000Z
SUMMARY:
END:VEVENT
END:VCALENDAR`;

test("parses timed and all-day events and skips invalid ones", () => {
  const result = parseCalendarEvents(sample);
  assert.equal(result.events.length, 2);
  assert.equal(result.skipped, 1);

  const [museum, freeDay] = result.events;
  assert.equal(museum.title, "Museum");
  assert.equal(museum.location, "Osaka");
  assert.equal(museum.start.toISOString(), "2026-12-10T09:00:00.000Z");
  assert.equal(museum.end.toISOString(), "2026-12-10T10:30:00.000Z");
  assert.equal(museum.allDay, false);

  assert.equal(freeDay.title, "Free day");
  assert.equal(freeDay.allDay, true);
  assert.equal(freeDay.start.toISOString(), "2026-12-11T09:00:00.000Z");
});

test("caps imports at the requested limit", () => {
  const result = parseCalendarEvents(sample, 1);
  assert.equal(result.events.length, 1);
  assert.equal(result.skipped, 2);
});

test("throws on text that is not a calendar", () => {
  assert.throws(() => parseCalendarEvents("not a calendar"));
});
