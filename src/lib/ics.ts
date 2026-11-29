export interface CalendarTrip {
  id: string;
  title: string;
  description: string;
  startDate: Date;
  endDate: Date;
  destinationCity?: string | null;
}

export interface CalendarActivity {
  id: string;
  title: string;
  description: string | null;
  address: string | null;
  startTime: Date;
  endTime: Date;
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Fold a content line to 75 octets, continuing with a leading space. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let bytes = 0;

  for (const char of line) {
    const width = encoder.encode(char).length;
    if (bytes + width > 74) {
      parts.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += width;
  }
  parts.push(current);

  return parts.join("\r\n ");
}

function utcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function buildTripCalendar(
  trip: CalendarTrip,
  activities: CalendarActivity[],
  now = new Date(),
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Musafir-Go//Trip Planner//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(trip.title)}`,
    `X-WR-CALDESC:${escapeText(trip.description)}`,
  ];

  const stamp = utcStamp(now);

  lines.push(
    "BEGIN:VEVENT",
    `UID:trip-${trip.id}@musafirgo`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dateOnly(trip.startDate)}`,
    `DTEND;VALUE=DATE:${dateOnly(addDays(trip.endDate, 1))}`,
    `SUMMARY:${escapeText(`Trip: ${trip.title}`)}`,
    `DESCRIPTION:${escapeText(trip.description)}`,
  );
  if (trip.destinationCity) {
    lines.push(`LOCATION:${escapeText(trip.destinationCity)}`);
  }
  lines.push("END:VEVENT");

  for (const activity of activities) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:activity-${activity.id}@musafirgo`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${utcStamp(activity.startTime)}`,
      `DTEND:${utcStamp(activity.endTime)}`,
      `SUMMARY:${escapeText(activity.title)}`,
    );
    if (activity.description) {
      lines.push(`DESCRIPTION:${escapeText(activity.description)}`);
    }
    if (activity.address || trip.destinationCity) {
      lines.push(
        `LOCATION:${escapeText(activity.address || trip.destinationCity || "")}`,
      );
    }
    lines.push("STATUS:CONFIRMED", "END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
