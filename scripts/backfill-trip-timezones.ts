import "dotenv/config";
import tzlookup from "tz-lookup";
import { prisma } from "../src/lib/prisma.js";

const trips = await prisma.trip.findMany({
  where: { timeZone: null },
  select: {
    id: true,
    destinationLat: true,
    destinationLng: true,
    locations: { select: { latitude: true, longitude: true }, take: 1 },
  },
});

let updated = 0;
for (const trip of trips) {
  const first = trip.locations[0];
  const coords =
    first ??
    (trip.destinationLat != null && trip.destinationLng != null
      ? { latitude: trip.destinationLat, longitude: trip.destinationLng }
      : null);
  if (!coords) continue;
  try {
    const zone = tzlookup(coords.latitude, coords.longitude);
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
    await prisma.trip.update({
      where: { id: trip.id },
      data: { timeZone: zone },
    });
    updated += 1;
  } catch {
    // Leave trips without a reliable timezone untouched.
  }
}

console.log(`Backfilled ${updated} of ${trips.length} trips.`);
await prisma.$disconnect();
