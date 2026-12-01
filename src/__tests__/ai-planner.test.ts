import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aiApplyRevisionSchema,
  aiRevisionOperationSchema,
  aiTripDraftRequestSchema,
  aiTripDraftSchema,
} from "../lib/ai-schemas.js";

const draft = {
  title: "Istanbul in April",
  description: "A calm Muslim-friendly city break.",
  destinationCity: "Istanbul",
  currency: "TRY",
  startDate: "2026-04-10",
  endDate: "2026-04-12",
  dateSuggestions: [
    {
      startDate: "2026-04-10",
      endDate: "2026-04-12",
      reason: "Mild spring weather.",
    },
  ],
  days: [
    {
      date: "2026-04-10",
      activities: [
        {
          title: "Hagia Sophia",
          startTime: "09:00",
          endTime: "11:00",
          address: "Sultan Ahmet, Istanbul",
        },
      ],
    },
  ],
};

test("AI trip drafts require valid dates, times and currency", () => {
  const parsed = aiTripDraftSchema.parse(draft);
  assert.equal(parsed.currency, "TRY");
  assert.equal(
    aiTripDraftSchema.safeParse({
      ...draft,
      days: [
        {
          date: "2026-04-10",
          activities: [
            { title: "Bad", startTime: "25:00", endTime: "10:00" },
          ],
        },
      ],
    }).success,
    false,
  );
  assert.equal(
    aiTripDraftSchema.safeParse({ ...draft, currency: "LIRA" }).success,
    false,
  );
});

test("AI draft requests require both dates or neither", () => {
  assert.equal(
    aiTripDraftRequestSchema.safeParse({
      prompt: "Five days in Istanbul with halal food",
      startDate: "2026-04-10",
    }).success,
    false,
  );
  assert.equal(
    aiTripDraftRequestSchema.safeParse({
      prompt: "Five days in Istanbul with halal food",
    }).success,
    true,
  );
});

test("AI revision operations require known shapes and bounded lists", () => {
  const add = aiRevisionOperationSchema.parse({
    type: "add_activity",
    date: "2026-04-11",
    title: "Halal dinner",
    startTime: "19:00",
    endTime: "20:30",
  });
  assert.equal(add.type, "add_activity");

  assert.equal(
    aiRevisionOperationSchema.safeParse({
      type: "delete_activity",
      activityId: "",
    }).success,
    false,
  );
  assert.equal(
    aiApplyRevisionSchema.safeParse({ operations: [] }).success,
    false,
  );
});
