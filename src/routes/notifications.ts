import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { markNotificationsReadSchema, parseBody } from "../lib/validation.js";

const router = Router();

router.use(requireAuth);

const actorSelect = {
  id: true,
  username: true,
  name: true,
  image: true,
  homeCity: true,
  createdAt: true,
} as const;

type Actor = {
  id: string;
  username: string | null;
  name: string | null;
  image: string | null;
  homeCity: string | null;
  createdAt: Date;
};

const tripSelect = {
  id: true,
  title: true,
  startDate: true,
  endDate: true,
  imageUrl: true,
  isDraft: true,
} as const;

function serializeActor(actor: Actor) {
  return {
    id: actor.id,
    username: actor.username ?? "",
    name: actor.name,
    image: actor.image,
    homeCity: actor.homeCity,
    createAt: actor.createdAt.toISOString(),
  };
}

async function followingSet(viewerId: string, actorIds: string[]) {
  if (actorIds.length === 0) return new Set<string>();
  const rows = await prisma.follow.findMany({
    where: { followerId: viewerId, followingId: { in: actorIds } },
    select: { followingId: true },
  });
  return new Set(rows.map((row) => row.followingId));
}

// GET /api/notifications – latest follow and shared-plan activity.
router.get("/", async (req: AuthRequest, res) => {
  try {
    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          type: true,
          readAt: true,
          createdAt: true,
          actor: { select: actorSelect },
          trip: { select: tripSelect },
        },
      }),
      prisma.notification.count({
        where: { userId: req.user!.id, readAt: null },
      }),
    ]);

    const actors = rows
      .map((row) => row.actor)
      .filter((actor): actor is Actor => Boolean(actor));
    const following = await followingSet(
      req.user!.id,
      actors.map((actor) => actor.id),
    );

    res.json({
      unreadCount,
      notifications: rows.map((row) => ({
        id: row.id,
        type: row.type,
        readAt: row.readAt?.toISOString() ?? null,
        createAt: row.createdAt.toISOString(),
        actor: row.actor ? serializeActor(row.actor) : null,
        trip: row.trip
          ? {
              id: row.trip.id,
              title: row.trip.title,
              startDate: row.trip.startDate.toISOString(),
              endDate: row.trip.endDate.toISOString(),
              imageUrl: row.trip.imageUrl,
              isDraft: row.trip.isDraft,
            }
          : null,
        isFollowing: row.actor ? following.has(row.actor.id) : false,
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load notifications" });
  }
});

// GET /api/notifications/unread-count – tiny poll for the navbar badge.
router.get("/unread-count", async (req: AuthRequest, res) => {
  try {
    const unreadCount = await prisma.notification.count({
      where: { userId: req.user!.id, readAt: null },
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ unreadCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to count notifications" });
  }
});

// POST /api/notifications/read – mark all, or a specific set, as read.
router.post("/read", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(markNotificationsReadSchema, req, res);
    if (!body) return;

    await prisma.notification.updateMany({
      where: {
        userId: req.user!.id,
        readAt: null,
        ...(body.ids?.length ? { id: { in: body.ids } } : {}),
      },
      data: { readAt: new Date() },
    });

    const unreadCount = await prisma.notification.count({
      where: { userId: req.user!.id, readAt: null },
    });
    res.json({ unreadCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update notifications" });
  }
});

export default router;
