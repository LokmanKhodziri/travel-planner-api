import assert from "node:assert/strict";
import { test } from "node:test";
import { feedbackSchema } from "../lib/validation.js";

test("feedback accepts a useful message and optional page", () => {
  const result = feedbackSchema.safeParse({
    message: "The planner was clear, but notes on a stop were hard to find.",
    page: "/trips/abc",
  });
  assert.equal(result.success, true);
});

test("feedback rejects short messages", () => {
  const result = feedbackSchema.safeParse({ message: "too short" });
  assert.equal(result.success, false);
});

test("feedback rejects very long messages", () => {
  const result = feedbackSchema.safeParse({ message: "x".repeat(4001) });
  assert.equal(result.success, false);
});

test("feedback trims the message", () => {
  const result = feedbackSchema.safeParse({
    message: "  A clear note about the map.  ",
  });
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.data.message, "A clear note about the map.");
});
