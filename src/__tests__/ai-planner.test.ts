import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aiApplyRevisionSchema,
  aiBillScanResultSchema,
  aiBillTextRequestSchema,
  aiExpenseSuggestionSchema,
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

test("AI drafts accept a timezone, budget and itemized expenses", () => {
  const parsed = aiTripDraftSchema.parse({
    ...draft,
    timeZone: "Europe/Istanbul",
    budget: {
      totalAmount: 12_000,
      categoryBudgets: { FOOD: 3_000, TRANSPORT: 4_000 },
    },
    expenses: [
      {
        title: "Airport transfer",
        category: "TRANSPORT",
        amount: 450,
        date: "2026-04-10",
      },
    ],
  });
  assert.equal(parsed.timeZone, "Europe/Istanbul");
  assert.equal(parsed.budget?.totalAmount, 12_000);
  assert.equal(parsed.expenses?.[0].category, "TRANSPORT");
  assert.equal(
    aiTripDraftSchema.safeParse({
      ...draft,
      expenses: [
        { title: "Bad", category: "MISC", amount: 10, date: "2026-04-10" },
      ],
    }).success,
    false,
  );
});

test("AI budget plans require a tier, day allocations and totals", () => {
  const parsed = aiExpenseSuggestionSchema.parse({
    summary: "A comfortable three-day budget.",
    tier: "comfort",
    tierNotes: "Comfort: metro and taxi mix, 4-star stays, mid-range halal food.",
    totalBudget: 3_000,
    budget: { totalAmount: 3_000, categoryBudgets: { FOOD: 900 } },
    dayAllocations: [
      {
        date: "2026-04-10",
        amount: 1_500,
        focus: "Old city and mosques",
        transport: "Metro and walking",
      },
      {
        date: "2026-04-11",
        amount: 1_500,
        focus: "Bosphorus day",
        transport: "Tram and ferry",
      },
    ],
    expenses: [
      {
        title: "Halal dinner",
        category: "FOOD",
        amount: 120,
        date: "2026-04-10",
      },
    ],
    warnings: [],
    suggestions: ["Use the metro for the old city."],
  });
  assert.equal(parsed.expenses.length, 1);
  assert.equal(parsed.dayAllocations.length, 2);
  assert.equal(
    aiExpenseSuggestionSchema.safeParse({
      summary: "x",
      budget: { totalAmount: 0 },
      expenses: [],
    }).success,
    false,
  );
});

test("bill text requests require a short text block", () => {
  assert.equal(aiBillTextRequestSchema.safeParse({ text: "abc" }).success, false);
  assert.equal(
    aiBillTextRequestSchema.safeParse({ text: "TOTAL MYR 46.50" }).success,
    true,
  );
});

test("AI bill scans require a real amount, currency and date", () => {
  const parsed = aiBillScanResultSchema.parse({
    isReceipt: true,
    title: "Nasi Kandar Pelita",
    amount: 46.5,
    currency: "MYR",
    date: "2026-12-01",
    category: "FOOD",
    notes: "",
    confidence: "high",
  });
  assert.equal(parsed.amount, 46.5);
  assert.equal(
    aiBillScanResultSchema.safeParse({ ...parsed, currency: "RM" }).success,
    false,
  );
  assert.equal(
    aiBillScanResultSchema.safeParse({ ...parsed, date: "01/12/2026" }).success,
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
