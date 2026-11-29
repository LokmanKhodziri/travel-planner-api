import { prisma } from "./prisma.js";
import type { TripRole } from "./trip-roles.js";

export { canEditTrip, canManageTrip, canViewTrip } from "./trip-roles.js";
export type { TripRole } from "./trip-roles.js";

export const READ_ROLES = ["OWNER", "EDITOR", "VIEWER"] as const;
export const EDIT_ROLES = ["OWNER", "EDITOR"] as const;
export const MANAGE_ROLES = ["OWNER"] as const;

/**
 * Prisma filter for trips the user belongs to. Pass roles to require a
 * specific permission level (for example, `["OWNER", "EDITOR"]` to edit).
 */
export function tripMemberFilter(userId: string, roles?: TripRole[]) {
  return {
    members: {
      some: {
        userId,
        ...(roles?.length ? { role: { in: roles } } : {}),
      },
    },
  };
}

export async function getTripForRole(
  tripId: string,
  userId: string,
  roles: readonly TripRole[],
) {
  return prisma.trip.findFirst({
    where: { id: tripId, ...tripMemberFilter(userId, [...roles]) },
  });
}

export async function getTripRole(
  tripId: string,
  userId: string,
): Promise<TripRole | null> {
  const membership = await prisma.tripMember.findUnique({
    where: { tripId_userId: { tripId, userId } },
    select: { role: true },
  });
  return membership?.role ?? null;
}
