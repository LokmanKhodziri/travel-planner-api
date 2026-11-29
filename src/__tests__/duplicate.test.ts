import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicateTripSchema } from "../lib/validation.js";

test("duplicate accepts a custom title and dates", () => {
  const parsed = duplicateTripSchema.parse({
    title: "Kuala Lumpur again",
    startDate: "2027-01-10T00:00:00.000Z",
    endDate: "2027-01-14T00:00:00.000Z",
  });
  assert.equal(parsed.title, "Kuala Lumpur again");
  assert.equal(parsed.startDate?.toISOString(), "2027-01-10T00:00:00.000Z");
});

test("duplicate can be called without a body", () => {
  const parsed = duplicateTripSchema.parse({});
  assert.equal(parsed.title, undefined);
  assert.equal(parsed.startDate, undefined);
});

test("duplicate rejects an unparseable date", () => {
  assert.throws(() => duplicateTripSchema.parse({ startDate: "not-a-date" }));
});
