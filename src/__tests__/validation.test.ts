import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createExpenseSchema,
  createTripSchema,
  deleteAccountSchema,
  placePhotoQuerySchema,
  resetPasswordSchema,
  travelersSchema,
} from "../lib/validation.js";

test("trip validation rejects an end date before the start date", () => {
  const result = createTripSchema.safeParse({
    title: "Test trip",
    description: "A trip",
    startDate: "2026-12-10",
    endDate: "2026-12-01",
  });
  assert.equal(result.success, false);
});

test("travelers are trimmed and deduplicated", () => {
  const parsed = travelersSchema.parse({
    travelers: [" Aisyah ", "Aisyah", "Omar"],
  });
  assert.deepEqual(parsed.travelers, ["Aisyah", "Omar"]);
});

test("expense validation accepts payer and split fields", () => {
  const parsed = createExpenseSchema.parse({
    title: "Dinner",
    amount: "120.50",
    currency: "myr",
    category: "FOOD",
    expenseDate: "2026-12-10",
    paidBy: "Aisyah",
    splitBetween: ["Aisyah", "Omar"],
  });
  assert.equal(parsed.amount, 120.5);
  assert.equal(parsed.currency, "MYR");
  assert.equal(parsed.paidBy, "Aisyah");
  assert.deepEqual(parsed.splitBetween, ["Aisyah", "Omar"]);
});

test("password reset requires at least 8 characters", () => {
  assert.equal(
    resetPasswordSchema.safeParse({ token: "abc", password: "short" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({
      token: "abc",
      password: "long-enough",
    }).success,
    true,
  );
});

test("account deletion requires the DELETE confirmation", () => {
  assert.equal(
    deleteAccountSchema.safeParse({ confirm: "delete me" }).success,
    false,
  );
  assert.equal(
    deleteAccountSchema.safeParse({ confirm: "DELETE", password: "x" }).success,
    true,
  );
});

test("place photo queries require a meaningful query", () => {
  assert.equal(placePhotoQuerySchema.safeParse({ query: "a" }).success, false);
  assert.equal(
    placePhotoQuerySchema.safeParse({ query: "Tokyo Tower" }).success,
    true,
  );
});
