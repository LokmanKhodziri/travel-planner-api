import assert from "node:assert/strict";
import { test } from "node:test";
import {
  centroid,
  medianPoint,
  pickModeTimeZone,
  validTimeZone,
} from "../lib/trip-timezone.js";

test("timezones are validated against Intl", () => {
  assert.equal(validTimeZone("Asia/Bangkok"), "Asia/Bangkok");
  assert.equal(validTimeZone("Not/AZone"), null);
  assert.equal(validTimeZone(null), null);
});

test("the most common stop timezone wins over an outlier", () => {
  const mode = pickModeTimeZone([
    "America/Los_Angeles",
    "Asia/Bangkok",
    "Asia/Bangkok",
    "Asia/Bangkok",
    null,
  ]);
  assert.deepEqual(mode, { zone: "Asia/Bangkok", count: 3 });
});

test("a single stop is not enough to decide a trip", () => {
  const mode = pickModeTimeZone(["Australia/Adelaide"]);
  assert.equal(mode?.count, 1);
});

test("the centroid follows the inlier stops", () => {
  assert.deepEqual(
    centroid([
      { latitude: 7, longitude: 100 },
      { latitude: 9, longitude: 102 },
    ]),
    { latitude: 8, longitude: 101 },
  );
  assert.equal(centroid([]), null);
});

test("the median ignores a far-away outlier", () => {
  const point = medianPoint([
    { latitude: 7.0, longitude: 100.4 },
    { latitude: 7.1, longitude: 100.5 },
    { latitude: 7.2, longitude: 100.6 },
    { latitude: 34.8, longitude: -118.2 },
  ]);
  assert.equal(point?.latitude, 7.1);
  assert.equal(point?.longitude, 100.4);
});
