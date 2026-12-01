import assert from "node:assert/strict";
import { test } from "node:test";
import type { AiTripDraft } from "../lib/ai-schemas.js";
import { applyPrayerGuardrails, type PrayerRow } from "../lib/ai-prayer.js";

const rows: PrayerRow[] = [
  {
    date: "2026-12-09",
    timings: {
      Fajr: "05:20",
      Dhuhr: "12:15",
      Asr: "15:30",
      Maghrib: "18:00",
      Isha: "19:10",
    },
  },
  {
    date: "2026-12-11",
    timings: {
      Fajr: "05:22",
      Dhuhr: "12:20",
      Asr: "15:35",
      Maghrib: "18:05",
      Isha: "19:15",
    },
  },
];

function draft(day: {
  date: string;
  activities: { title: string; startTime: string; endTime: string }[];
}): AiTripDraft {
  return {
    title: "Prayer test",
    description: "A test draft.",
    destinationCity: "Phuket, Thailand",
    currency: "THB",
    timeZone: "Asia/Bangkok",
    startDate: "2026-12-09",
    endDate: "2026-12-11",
    dateSuggestions: [
      {
        startDate: "2026-12-09",
        endDate: "2026-12-11",
        reason: "Test dates.",
      },
    ],
    days: [
      {
        date: day.date,
        activities: day.activities.map((activity) => ({
          ...activity,
          description: null,
          address: null,
        })),
      },
    ],
    prayerNotes: "Jummah is not applicable because the plan is not on a Friday.",
    halalNotes: null,
  };
}

test("a Friday draft gets Jummah and exact prayer times", () => {
  const result = applyPrayerGuardrails(
    draft({
      date: "2026-12-11",
      activities: [
        { title: "Phuket Old Town", startTime: "09:30", endTime: "13:00" },
        { title: "Dhuhr Prayer", startTime: "13:00", endTime: "13:30" },
        { title: "Asr Prayer", startTime: "18:00", endTime: "18:30" },
      ],
    }),
    rows,
  );

  const activities = result.days[0].activities;
  const jummah = activities.find((activity) => /jummah/i.test(activity.title));
  assert.ok(jummah);
  assert.equal(jummah?.startTime, "12:35");
  assert.equal(jummah?.endTime, "13:35");
  assert.equal(activities.some((activity) => /^Dhuhr/i.test(activity.title)), false);

  const oldTown = activities.find((activity) => /old town/i.test(activity.title));
  assert.ok(oldTown);
  assert.equal(oldTown?.endTime, "11:35");

  const asr = activities.find((activity) => /^Asr/i.test(activity.title));
  assert.equal(asr?.startTime, "15:45");

  assert.doesNotMatch(result.prayerNotes ?? "", /not applicable/i);
  assert.match(result.prayerNotes ?? "", /Jummah is scheduled on 2026-12-11/);
});

test("combined prayers are split onto the real times", () => {
  const result = applyPrayerGuardrails(
    draft({
      date: "2026-12-09",
      activities: [
        {
          title: "Asr & Maghrib Prayer",
          startTime: "17:15",
          endTime: "18:45",
        },
      ],
    }),
    rows,
  );

  const activities = result.days[0].activities;
  assert.equal(activities.length, 2);
  assert.equal(activities[0].title, "Asr Prayer");
  assert.equal(activities[0].startTime, "15:40");
  assert.equal(activities[1].title, "Maghrib Prayer");
  assert.equal(activities[1].startTime, "18:10");
});
