import { prisma } from "./prisma.js";

export const commentSelect = {
  id: true,
  body: true,
  createdAt: true,
  author: {
    select: {
      id: true,
      username: true,
      name: true,
      image: true,
    },
  },
} as const;

type CommentRow = {
  id: string;
  body: string;
  createdAt: Date;
  author: {
    id: string;
    username: string | null;
    name: string | null;
    image: string | null;
  };
};

export function serializeComment(
  comment: CommentRow,
  access?: { viewerId?: string; ownerId?: string; isAdmin?: boolean },
) {
  const canEdit = Boolean(
    access?.viewerId && access.viewerId === comment.author.id,
  );
  const canDelete =
    canEdit ||
    Boolean(
      access?.viewerId &&
        (access.isAdmin || access.viewerId === access.ownerId),
    );

  return {
    id: comment.id,
    body: comment.body,
    createAt: comment.createdAt.toISOString(),
    canEdit,
    canDelete,
    author: {
      id: comment.author.id,
      username: comment.author.username ?? "",
      name: comment.author.name,
      image: comment.author.image,
    },
  };
}

/** Best-effort owner alert for a new trip comment. */
export async function notifyTripOwner(input: {
  tripId: string;
  ownerId: string;
  actorId: string;
}) {
  if (input.ownerId === input.actorId) return;

  const owner = await prisma.user.findUnique({
    where: { id: input.ownerId },
    select: { notifyTripComments: true },
  });
  if (!owner?.notifyTripComments) return;

  const existing = await prisma.notification.findFirst({
    where: {
      userId: input.ownerId,
      actorId: input.actorId,
      type: "TRIP_COMMENT",
      tripId: input.tripId,
    },
    select: { id: true },
  });

  if (existing) {
    await prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: null, createdAt: new Date() },
    });
  } else {
    await prisma.notification.create({
      data: {
        userId: input.ownerId,
        actorId: input.actorId,
        type: "TRIP_COMMENT",
        tripId: input.tripId,
      },
    });
  }
}
