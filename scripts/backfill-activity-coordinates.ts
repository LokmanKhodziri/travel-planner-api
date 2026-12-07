import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";

/**
 * Older AI trips stored geocoded places in Location but left the matching
 * activity latitude/longitude null. That breaks map pins and travel times.
 * This backfills only missing coordinates and only when a saved location has
 * the same normalized title.
 */
function key(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const trips = await prisma.trip.findMany({
  select: {
    id: true,
    locations: {
      select: { locationTitle: true, latitude: true, longitude: true },
    },
    activities: {
      select: {
        id: true,
        title: true,
        latitude: true,
        longitude: true,
      },
    },
  },
});

let updated = 0;
for (const trip of trips) {
  const byTitle = new Map(
    trip.locations.map((location) => [key(location.locationTitle), location]),
  );
  const groups = new Map<
    string,
    { latitude: number; longitude: number; ids: string[] }
  >();

  for (const activity of trip.activities) {
    if (activity.latitude != null && activity.longitude != null) continue;
    const location = byTitle.get(key(activity.title));
    if (!location) continue;
    const group = groups.get(key(activity.title)) ?? {
      latitude: location.latitude,
      longitude: location.longitude,
      ids: [],
    };
    group.ids.push(activity.id);
    groups.set(key(activity.title), group);
  }

  for (const group of groups.values()) {
    const result = await prisma.itineraryActivity.updateMany({
      where: { id: { in: group.ids } },
      data: {
        latitude: group.latitude,
        longitude: group.longitude,
      },
    });
    updated += result.count;
  }
}

console.log(`Backfilled coordinates for ${updated} activities.`);
await prisma.$disconnect();
