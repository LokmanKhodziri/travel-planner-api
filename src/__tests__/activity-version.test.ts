import assert from "node:assert/strict";
import { test } from "node:test";
import { updateActivitySchema } from "../lib/validation.js";

test("activity updates accept a version for optimistic locking", () => {
  const parsed = updateActivitySchema.parse({ title: "Museum", version: "3" });
  assert.equal(parsed.version, 3);
});

test("activity updates reject a negative version", () => {
  assert.throws(() => updateActivitySchema.parse({ version: -1 }));
});

test("activity updates remain compatible without a version", () => {
  const parsed = updateActivitySchema.parse({ title: "Museum" });
  assert.equal(parsed.version, undefined);
});
