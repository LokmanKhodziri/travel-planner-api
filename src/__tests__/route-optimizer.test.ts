import assert from "node:assert/strict";
import { test } from "node:test";

// Force the deterministic fallback so the test never calls a maps provider.
delete process.env.GEOAPIFY_API_KEY;
delete process.env.GOOGLE_MAPS_API_KEY;

const { optimizeDayRoute, dateKeyInTimeZone } = await import(
  "../services/route-optimizer.js"
);

function activity(
  id: string,
  title: string,
  longitude: number,
  startHour: number,
) {
  const start = new Date(Date.UTC(2026, 11, 10, startHour, 0, 0));
  const end = new Date(Date.UTC(2026, 11, 10, startHour + 1, 0, 0));
  return {
    id,
    title,
    latitude: 0,
    longitude,
    startTime: start,
    endTime: end,
  };
}

test("date keys use the trip timezone, not UTC", () => {
  const late = new Date("2026-12-07T17:30:00.000Z");
  assert.equal(dateKeyInTimeZone(late, "Asia/Bangkok"), "2026-12-08");
  assert.equal(dateKeyInTimeZone(late, "UTC"), "2026-12-07");
});

test("optimizeDayRoute keeps the chosen start and end and shortens the path", async () => {
  const points = [
    activity("a", "Start", 0, 9),
    activity("b", "Far stop", 9, 10),
    activity("c", "Near stop", 1, 11),
    activity("d", "End", 10, 12),
  ];

  const result = await optimizeDayRoute({
    activities: points,
    mode: "driving",
    startActivityId: "a",
    endActivityId: "d",
  });

  assert.deepEqual(
    result.activities.map((item) => item.id),
    ["a", "c", "b", "d"],
  );
  assert.ok(result.savedSeconds > 0);
  assert.equal(result.activities[0].id, "a");
  assert.equal(result.activities.at(-1)?.id, "d");
});

test("optimizeDayRoute requires at least two stops", async () => {
  await assert.rejects(
    () =>
      optimizeDayRoute({
        activities: [activity("a", "Only", 0, 9)],
        mode: "walking",
      }),
    /at least two/i,
  );
});
