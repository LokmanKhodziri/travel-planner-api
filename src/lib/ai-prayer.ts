import type { AiTripDraft } from "./ai-schemas.js";

const PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;
type PrayerName = (typeof PRAYERS)[number];

export interface PrayerRow {
  date: string;
  timings: Record<PrayerName, string>;
}

function minutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function clock(value: number) {
  const normalized = ((value % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(
    normalized % 60,
  ).padStart(2, "0")}`;
}

function prayersIn(title: string): PrayerName[] {
  return PRAYERS.filter((name) =>
    new RegExp(`\\b${name}\\b`, "i").test(title),
  );
}

function isPrayerOnly(title: string) {
  const rest = title
    .replace(
      /\b(fajr|dhuhr|asr|maghrib|isha|jummah|juma'?ah|prayer|prayers|and)\b/gi,
      "",
    )
    .replace(/[^a-z]/gi, "");
  return rest.length === 0;
}

function isTravel(title: string) {
  return /\b(drive|flight|travel|transfer|train|bus|ferry|check-?in)\b/i.test(
    title,
  );
}

function isFriday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 5;
}

function overlaps(
  start: number,
  end: number,
  rangeStart: number,
  rangeEnd: number,
) {
  return start < rangeEnd && end > rangeStart;
}

/**
 * Deterministic prayer guardrails for an AI draft.
 *
 * The model is good at choosing places but can forget that a date is a Friday,
 * or place Asr at 18:00. These rules run after normalisation so the clock and
 * Jummah are correct even when the model ignores the prompt.
 */
export function applyPrayerGuardrails(
  draft: AiTripDraft,
  rows: PrayerRow[],
): AiTripDraft {
  let fridayDate: string | null = null;

  const days = draft.days.map((day) => {
    const row = rows.find((item) => item.date === day.date);
    const activities = day.activities.map((activity) => ({ ...activity }));
    const friday = isFriday(day.date);
    if (friday) fridayDate = day.date;

    let jummahStart: number | null = null;
    let jummahEnd: number | null = null;

    if (friday) {
      const dhuhr = row ? minutes(row.timings.Dhuhr) : 12 * 60 + 20;
      jummahStart = dhuhr + 15;
      jummahEnd = jummahStart + 60;

      const jummahIndex = activities.findIndex((activity) =>
        /\b(jummah|juma'?ah|friday prayer)\b/i.test(activity.title),
      );
      const dhuhrIndex = activities.findIndex(
        (activity) =>
          /\bdhuhr\b/i.test(activity.title) && isPrayerOnly(activity.title),
      );

      if (jummahIndex >= 0) {
        activities[jummahIndex].startTime = clock(jummahStart);
        activities[jummahIndex].endTime = clock(jummahEnd);
      } else if (dhuhrIndex >= 0) {
        activities[dhuhrIndex] = {
          ...activities[dhuhrIndex],
          title: "Jummah Prayer",
          description:
            activities[dhuhrIndex].description ??
            "Friday congregational prayer at the nearest mosque.",
          startTime: clock(jummahStart),
          endTime: clock(jummahEnd),
        };
      } else {
        activities.push({
          title: "Jummah Prayer",
          description:
            "Friday congregational prayer at the nearest mosque.",
          address: "Nearest mosque",
          startTime: clock(jummahStart),
          endTime: clock(jummahEnd),
        });
      }

      // Keep the midday window free, but do not cut a travel leg short.
      const windowStart = Math.max(11 * 60 + 30, jummahStart - 60);
      for (const activity of activities) {
        if (/\b(jummah|juma'?ah|friday prayer)\b/i.test(activity.title)) {
          continue;
        }
        if (isTravel(activity.title)) continue;
        const start = minutes(activity.startTime);
        const end = minutes(activity.endTime);
        if (!overlaps(start, end, windowStart, jummahEnd)) continue;
        if (start < windowStart) {
          activity.endTime = clock(windowStart);
        } else {
          const duration = Math.max(end - start, 30);
          activity.startTime = clock(jummahEnd);
          activity.endTime = clock(jummahEnd + duration);
        }
      }
    }

    if (row) {
      const next: typeof activities = [];
      for (const activity of activities) {
        const detected = prayersIn(activity.title);
        if (detected.length === 0) {
          next.push(activity);
          continue;
        }
        if (friday && detected.includes("Dhuhr")) {
          // Jummah replaces the Dhuhr stop on Fridays.
          next.push(activity);
          continue;
        }
        if (detected.length >= 2 && isPrayerOnly(activity.title)) {
          for (const name of detected) {
            const start = minutes(row.timings[name]) + 10;
            next.push({
              ...activity,
              title: `${name} Prayer`,
              startTime: clock(start),
              endTime: clock(start + 30),
            });
          }
          continue;
        }
        if (detected.length === 1) {
          const start = minutes(row.timings[detected[0]]) + 10;
          if (isPrayerOnly(activity.title)) {
            next.push({
              ...activity,
              startTime: clock(start),
              endTime: clock(start + 30),
            });
          } else {
            const duration = Math.min(
              Math.max(minutes(activity.endTime) - minutes(activity.startTime), 30),
              90,
            );
            next.push({
              ...activity,
              startTime: clock(start),
              endTime: clock(start + duration),
            });
          }
          continue;
        }
        // A multi-prayer activity with other tasks keeps a real block.
        const start = Math.min(...detected.map((name) => minutes(row.timings[name]))) + 10;
        const end = Math.max(...detected.map((name) => minutes(row.timings[name]))) + 40;
        next.push({ ...activity, startTime: clock(start), endTime: clock(end) });
      }
      activities.length = 0;
      activities.push(...next);
    }

    activities.sort(
      (left, right) => minutes(left.startTime) - minutes(right.startTime),
    );

    return { ...day, activities: activities.slice(0, 8) };
  });

  let prayerNotes = draft.prayerNotes ?? "";
  if (fridayDate) {
    prayerNotes = prayerNotes
      .replace(
        /[^.]*\bjummah\b[^.]*(?:not|isn't|none|no)\s+(?:applicable|required|needed|scheduled)[^.]*\.?/gi,
        "",
      )
      .replace(/[^.]*\bno jummah\b[^.]*\.?/gi, "")
      .replace(
        /[^.]*\bnone of the trip days is a friday\b[^.]*\.?/gi,
        "",
      )
      .replace(/\s{2,}/g, " ")
      .trim();
    const jummahNote = `Jummah is scheduled on ${fridayDate} at the nearest mosque.`;
    prayerNotes = prayerNotes ? `${prayerNotes} ${jummahNote}` : jummahNote;
  }

  return {
    ...draft,
    days,
    prayerNotes: prayerNotes || null,
  };
}

function isPrayerTitle(title: string) {
  return /\b(fajr|dhuhr|asr|maghrib|isha|jummah|juma'?ah|prayer|solat|surau)\b/i.test(
    title,
  );
}

/**
 * A light deterministic repair pass. Prayer blocks stay anchored to Aladhan
 * times; other stops are moved out of the prayer window and then pushed apart.
 * The LLM repair loop handles anything that remains.
 */
export function repairTimelineOverlaps(
  draft: AiTripDraft,
  rows: PrayerRow[] = [],
): AiTripDraft {
  const days = draft.days.map((day) => {
    const activities = day.activities.map((activity) => ({ ...activity }));
    const row = rows.find((item) => item.date === day.date);

    const prayerWindows = [
      ...(row
        ? (["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const).map(
            (name) => {
              const at = minutes(row.timings[name]) ?? 0;
              return { start: at - 15, end: at + 30 };
            },
          )
        : []),
      ...activities
        .filter((activity) => isPrayerTitle(activity.title))
        .map((activity) => ({
          start: minutes(activity.startTime) ?? 0,
          end: minutes(activity.endTime) ?? 0,
        })),
    ];

    for (let pass = 0; pass < 2; pass += 1) {
      for (const activity of activities) {
        if (isPrayerTitle(activity.title)) continue;
        let start = minutes(activity.startTime) ?? 0;
        let end = minutes(activity.endTime) ?? start + 30;

        for (const prayer of prayerWindows) {
          if (end <= prayer.start || start >= prayer.end) continue;
          if (start < prayer.start && prayer.start - start >= 30) {
            end = prayer.start;
          } else {
            const duration = Math.max(end - start, 30);
            start = prayer.end;
            end = start + duration;
          }
        }

        activity.startTime = clock(start);
        activity.endTime = clock(end);
      }

      activities.sort(
        (left, right) =>
          (minutes(left.startTime) ?? 0) - (minutes(right.startTime) ?? 0),
      );

      let previousEnd = 0;
      for (const activity of activities) {
        const start = minutes(activity.startTime) ?? 0;
        const end = minutes(activity.endTime) ?? start + 30;
        if (isPrayerTitle(activity.title)) {
          previousEnd = Math.max(previousEnd, end);
          continue;
        }
        if (start < previousEnd + 15) {
          const duration = Math.max(end - start, 30);
          activity.startTime = clock(previousEnd + 15);
          activity.endTime = clock(previousEnd + 15 + duration);
        }
        previousEnd = Math.max(previousEnd, minutes(activity.endTime) ?? end);
      }
    }

    return {
      ...day,
      activities: activities.filter((activity) => {
        const start = minutes(activity.startTime);
        return start != null && start < 22 * 60 + 30;
      }),
    };
  });

  return { ...draft, days };
}
