import type { Prisma, TripEventType } from "@prisma/client";
import { prisma } from "./prisma.js";

/** Best-effort audit entry; the trip action itself must still succeed. */
export async function recordTripEvent(input: {
  tripId: string;
  actorId: string;
  type: TripEventType;
  metadata?: Prisma.InputJsonValue;
}) {
  try {
    await prisma.tripEvent.create({
      data: {
        tripId: input.tripId,
        actorId: input.actorId,
        type: input.type,
        ...(input.metadata !== undefined
          ? { metadata: input.metadata }
          : {}),
      },
    });
  } catch (e) {
    console.error("Failed to record trip activity:", e);
  }
}
