import assert from "node:assert/strict";
import { test } from "node:test";
import { jobBackoffMs } from "../services/jobs.js";
import { enqueueRecommendationsSchema } from "../lib/validation.js";

test("failed jobs back off exponentially and cap at one minute", () => {
  assert.equal(jobBackoffMs(1), 2_000);
  assert.equal(jobBackoffMs(2), 4_000);
  assert.equal(jobBackoffMs(3), 8_000);
  assert.equal(jobBackoffMs(6), 60_000);
  assert.equal(jobBackoffMs(20), 60_000);
});

test("recommendation jobs accept radius, exclusions and extended mode", () => {
  const parsed = enqueueRecommendationsSchema.parse({
    radius: "8000",
    exclude: ["place-1", "place-2"],
    extended: true,
  });
  assert.equal(parsed.radius, 8000);
  assert.deepEqual(parsed.exclude, ["place-1", "place-2"]);
  assert.equal(parsed.extended, true);
});

test("recommendation jobs reject oversized exclusion lists", () => {
  assert.throws(() =>
    enqueueRecommendationsSchema.parse({
      exclude: Array.from({ length: 201 }, (_, index) => `place-${index}`),
    }),
  );
});
