import assert from "node:assert/strict";
import { test } from "node:test";
import { createTripSchema, updateTripSchema } from "../lib/validation.js";

const baseTrip = {
  title: "Japan",
  description: "Trip",
  startDate: "2026-12-10T00:00:00.000Z",
  endDate: "2026-12-12T00:00:00.000Z",
};

test("trip currency is normalized to upper case", () => {
  const created = createTripSchema.parse({ ...baseTrip, localCurrency: "jpy" });
  assert.equal(created.localCurrency, "JPY");

  const updated = updateTripSchema.parse({ localCurrency: "thb" });
  assert.equal(updated.localCurrency, "THB");
});

test("trip currency can be cleared", () => {
  const parsed = updateTripSchema.parse({ localCurrency: "" });
  assert.equal(parsed.localCurrency, null);
});

test("trip currency rejects malformed codes", () => {
  assert.throws(() =>
    createTripSchema.parse({ ...baseTrip, localCurrency: "JP" }),
  );
  assert.throws(() =>
    updateTripSchema.parse({ localCurrency: "JPYY" }),
  );
});
