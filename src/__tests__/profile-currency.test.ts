import assert from "node:assert/strict";
import { test } from "node:test";
import { updateProfileSchema } from "../lib/validation.js";

test("profile currency preferences normalize and accept a boolean toggle", () => {
  const parsed = updateProfileSchema.parse({
    preferredCurrency: "usd",
    autoConvertCurrency: true,
  });
  assert.equal(parsed.preferredCurrency, "USD");
  assert.equal(parsed.autoConvertCurrency, true);
});

test("profile currency preferences accept clearing the currency", () => {
  const parsed = updateProfileSchema.parse({ preferredCurrency: "" });
  assert.equal(parsed.preferredCurrency, null);
});

test("profile currency preferences reject malformed codes", () => {
  assert.throws(() =>
    updateProfileSchema.parse({ preferredCurrency: "US" }),
  );
  assert.throws(() =>
    updateProfileSchema.parse({ preferredCurrency: "US1" }),
  );
});
