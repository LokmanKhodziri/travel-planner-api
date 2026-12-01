import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

export const duplicateTripInclude = {
  locations: { orderBy: { order: "asc" } },
  activities: { orderBy: { startTime: "asc" } },
  budget: true,
  dateOptions: { orderBy: { startDate: "asc" } },
} satisfies Prisma.TripInclude;

export type DuplicableTrip = Prisma.TripGetPayload<{
  include: typeof duplicateTripInclude;
}>;

/**
 * Copy a trip the caller has already been authorised to read. Expenses,
 * photos, members and sharing settings are intentionally not copied.
 */
export async function createTripCopy(
  source: DuplicableTrip,
  userId: string,
  options: { title?: string; startDate?: Date; endDate?: Date } = {},
) {
  const startDate = options.startDate ?? source.startDate;
  const endDate = options.endDate ?? source.endDate;
  const title = (options.title ?? `Copy of ${source.title}`).slice(0, 200);

  const duplicate = await prisma.trip.create({
    data: {
      title,
      description: source.description,
      imageUrl: source.imageUrl,
      imageCredit: source.imageCredit,
      imageCreditUrl: source.imageCreditUrl,
      localCurrency: source.localCurrency,
      isDraft: source.isDraft,
      startDate,
      endDate,
      destinationCity: source.destinationCity,
      destinationLat: source.destinationLat,
      destinationLng: source.destinationLng,
      travelers: source.travelers,
      userId,
      members: { create: { userId, role: "OWNER" } },
      locations: {
        create: source.locations.map((location) => ({
          locationTitle: location.locationTitle,
          latitude: location.latitude,
          longitude: location.longitude,
          order: location.order,
        })),
      },
      activities: {
        create: source.activities.map((activity) => ({
          title: activity.title,
          description: activity.description,
          address: activity.address,
          latitude: activity.latitude,
          longitude: activity.longitude,
          startTime: activity.startTime,
          endTime: activity.endTime,
          order: activity.order,
        })),
      },
      dateOptions: {
        create: source.dateOptions.map((option) => ({
          label: option.label,
          startDate: option.startDate,
          endDate: option.endDate,
          targetFare: option.targetFare,
          currency: option.currency,
          airline: option.airline,
          note: option.note,
        })),
      },
      budget: source.budget
        ? {
            create: {
              currency: source.budget.currency,
              totalAmount: source.budget.totalAmount,
              categoryBudgets: source.budget.categoryBudgets ?? Prisma.JsonNull,
            },
          }
        : undefined,
    },
    include: {
      _count: {
        select: { locations: true, activities: true, expenses: true },
      },
    },
  });

  const { _count, ...rest } = duplicate;
  return { ...rest, role: "OWNER" as const, counts: _count };
}
