import { prisma } from "./prisma.js";

export const commentSelect = {
  id: true,
  body: true,
  parentId: true,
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
  parentId: string | null;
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
    parentId: comment.parentId,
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

/** Best-effort alert for a trip participant mentioned by a comment. */
export async function notifyCommentRecipient(input: {
  userId: string;
  tripId: string;
  actorId: string;
}) {
  if (input.userId === input.actorId) return;

  const recipient = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { notifyTripComments: true },
  });
  if (!recipient?.notifyTripComments) return;

  const existing = await prisma.notification.findFirst({
    where: {
      userId: input.userId,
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
        userId: input.userId,
        actorId: input.actorId,
        type: "TRIP_COMMENT",
        tripId: input.tripId,
      },
    });
  }
}

/** Best-effort owner alert for a new trip comment. */
export async function notifyTripOwner(input: {
  tripId: string;
  ownerId: string;
  actorId: string;
}) {
  await notifyCommentRecipient({
    userId: input.ownerId,
    tripId: input.tripId,
    actorId: input.actorId,
  });
}
