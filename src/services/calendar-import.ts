import ical from "node-ical";

export interface ParsedCalendarEvent {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  start: Date;
  end: Date;
  allDay: boolean;
}

export interface CalendarParseResult {
  events: ParsedCalendarEvent[];
  skipped: number;
}

interface RawCalendarEvent {
  type?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: Date | string;
  end?: Date | string;
  datetype?: string;
  uid?: string;
}

/**
 * Parse an uploaded ICS file into planner-friendly events.
 * Provider timezones are resolved by node-ical; all-day events become a
 * one-hour 09:00 activity so they still appear on the timeline.
 */
export function parseCalendarEvents(
  input: string,
  limit = 100,
): CalendarParseResult {
  if (!input.includes("BEGIN:VCALENDAR")) {
    throw new Error("That file is not an iCalendar file.");
  }

  const parsed = ical.sync.parseICS(
    input,
  ) as unknown as Record<string, RawCalendarEvent>;

  const events: ParsedCalendarEvent[] = [];
  let skipped = 0;

  for (const [key, item] of Object.entries(parsed)) {
    if (!item || item.type !== "VEVENT") continue;

    const title = item.summary?.trim();
    const startValue = item.start;
    if (!title || !startValue) {
      skipped += 1;
      continue;
    }

    const start = new Date(startValue);
    if (Number.isNaN(start.getTime())) {
      skipped += 1;
      continue;
    }

    let end = item.end ? new Date(item.end) : new Date(start.getTime() + 3_600_000);
    if (Number.isNaN(end.getTime()) || end <= start) {
      end = new Date(start.getTime() + 3_600_000);
    }

    const allDay = item.datetype === "date";
    const finalStart = allDay
      ? new Date(
          Date.UTC(
            start.getFullYear(),
            start.getMonth(),
            start.getDate(),
            9,
            0,
          ),
        )
      : start;
    const finalEnd = allDay
      ? new Date(finalStart.getTime() + 3_600_000)
      : end;

    events.push({
      uid: item.uid ?? key,
      title: title.slice(0, 200),
      description:
        item.description?.trim().slice(0, 2000) || undefined,
      location: item.location?.trim().slice(0, 500) || undefined,
      start: finalStart,
      end: finalEnd,
      allDay,
    });
  }

  events.sort((left, right) => left.start.getTime() - right.start.getTime());

  if (events.length > limit) {
    skipped += events.length - limit;
    events.length = limit;
  }

  return { events, skipped };
}
