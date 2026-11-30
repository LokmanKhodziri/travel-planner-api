import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createTripSchema,
  dateOptionSchema,
  setTripDatesSchema,
} from "../lib/validation.js";

const base = {
  title: "Draft Japan",
  description: "Plan first, lock the dates later.",
};

test("a draft trip accepts a day count without dates", () => {
  const result = createTripSchema.safeParse({
    ...base,
    isDraft: true,
    draftDays: 4,
  });
  assert.equal(result.success, true);
});

test("a draft trip requires a day count", () => {
  const result = createTripSchema.safeParse({ ...base, isDraft: true });
  assert.equal(result.success, false);
});

test("a dated trip requires both dates", () => {
  const result = createTripSchema.safeParse({ ...base });
  assert.equal(result.success, false);
});

test("a dated trip accepts a valid range", () => {
  const result = createTripSchema.safeParse({
    ...base,
    startDate: "2026-12-10",
    endDate: "2026-12-12",
  });
  assert.equal(result.success, true);
});

test("a dated trip rejects an end before the start", () => {
  const result = createTripSchema.safeParse({
    ...base,
    startDate: "2026-12-12",
    endDate: "2026-12-10",
  });
  assert.equal(result.success, false);
});

test("set dates validates the range", () => {
  assert.equal(
    setTripDatesSchema.safeParse({
      startDate: "2027-01-10",
      endDate: "2027-01-12",
    }).success,
    true,
  );
  assert.equal(
    setTripDatesSchema.safeParse({
      startDate: "2027-01-12",
      endDate: "2027-01-10",
    }).success,
    false,
  );
});

test("a date option accepts a label and a valid range", () => {
  const result = dateOptionSchema.safeParse({
    label: "March school holidays",
    startDate: "2027-03-10",
    endDate: "2027-03-12",
  });
  assert.equal(result.success, true);
});

test("a date option rejects an end before the start", () => {
  const result = dateOptionSchema.safeParse({
    label: "March school holidays",
    startDate: "2027-03-12",
    endDate: "2027-03-10",
  });
  assert.equal(result.success, false);
});

test("a date option requires a label", () => {
  const result = dateOptionSchema.safeParse({
    label: "",
    startDate: "2027-03-10",
    endDate: "2027-03-12",
  });
  assert.equal(result.success, false);
});

test("a date option accepts a price watch", () => {
  const result = dateOptionSchema.safeParse({
    label: "March school holidays",
    startDate: "2027-03-10",
    endDate: "2027-03-12",
    targetFare: 1200,
    currency: "myr",
    airline: "AirAsia KUL-KIX",
    note: "Direct, red-eye",
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.targetFare, 1200);
    assert.equal(result.data.currency, "MYR");
  }
});

test("a date option rejects a negative target fare", () => {
  const result = dateOptionSchema.safeParse({
    label: "March school holidays",
    startDate: "2027-03-10",
    endDate: "2027-03-12",
    targetFare: -1,
  });
  assert.equal(result.success, false);
});
