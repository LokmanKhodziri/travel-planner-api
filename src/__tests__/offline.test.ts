import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createActivitySchema,
  createExpenseSchema,
} from "../lib/validation.js";

test("activity creates accept an offline client id", () => {
  const parsed = createActivitySchema.parse({
    title: "Museum",
    startTime: "2026-12-01T09:00:00.000Z",
    endTime: "2026-12-01T10:00:00.000Z",
    clientId: "offline-123",
  });
  assert.equal(parsed.clientId, "offline-123");
});

test("expense creates accept an offline client id", () => {
  const parsed = createExpenseSchema.parse({
    title: "Lunch",
    amount: 20,
    category: "FOOD",
    expenseDate: "2026-12-01T12:00:00.000Z",
    clientId: "offline-456",
  });
  assert.equal(parsed.clientId, "offline-456");
});

test("offline client ids are length-limited", () => {
  assert.throws(() =>
    createActivitySchema.parse({
      title: "Museum",
      startTime: "2026-12-01T09:00:00.000Z",
      endTime: "2026-12-01T10:00:00.000Z",
      clientId: "x".repeat(101),
    }),
  );
});
