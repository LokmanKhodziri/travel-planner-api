import "dotenv/config";
import tzlookup from "tz-lookup";
import { prisma } from "../src/lib/prisma.js";
import { centroid, pickModeTimeZone } from "../src/lib/trip-timezone.js";

const trips = await prisma.trip.findMany({
  where: { timeZone: null },
  select: {
    id: true,
    destinationLat: true,
    destinationLng: true,
    locations: { select: { latitude: true, longitude: true } },
  },
});

let updated = 0;
for (const trip of trips) {
  const locatedZones = trip.locations
    .map((location) => {
      try {
        const zone = tzlookup(location.latitude, location.longitude);
        new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
        return { location, zone };
      } catch {
        return null;
      }
    })
    .filter(
      (item): item is { location: (typeof trip.locations)[number]; zone: string } =>
        Boolean(item),
    );

  const mode = pickModeTimeZone(locatedZones.map((item) => item.zone));
  const zone =
    mode && mode.count >= 2
      ? mode.zone
      : (locatedZones[0]?.zone ?? null);
  if (!zone) continue;

  const inliers = locatedZones
    .filter((item) => item.zone === zone)
    .map((item) => item.location);
  const point = centroid(inliers.length > 0 ? inliers : trip.locations);

  await prisma.trip.update({
    where: { id: trip.id },
    data: {
      timeZone: zone,
      ...(point
        ? {
            destinationLat: point.latitude,
            destinationLng: point.longitude,
          }
        : {}),
    },
  });
  updated += 1;
}

console.log(`Backfilled ${updated} of ${trips.length} trips.`);
await prisma.$disconnect();
