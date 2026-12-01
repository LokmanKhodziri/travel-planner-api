import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

router.use(requireAuth);

const feedTripSelect = {
  id: true,
  title: true,
  description: true,
  imageUrl: true,
  startDate: true,
  endDate: true,
  isDraft: true,
  destinationCity: true,
  createAt: true,
  updateAt: true,
  user: {
    select: {
      id: true,
      username: true,
      name: true,
      image: true,
      homeCity: true,
    },
  },
  _count: { select: { locations: true, activities: true } },
} as const;

// GET /api/feed/following – plans shared by travelers the viewer follows.
router.get("/following", async (req: AuthRequest, res) => {
  try {
    const scope = req.query.scope === "friends" ? "friends" : "all";
    const when =
      req.query.when === "upcoming"
        ? "upcoming"
        : req.query.when === "past"
          ? "past"
          : "all";

    const following = await prisma.follow.findMany({
      where: { followerId: req.user!.id },
      select: { followingId: true },
    });
    if (following.length === 0) {
      res.setHeader("Cache-Control", "no-store");
      res.json([]);
      return;
    }

    const [made, received] = await Promise.all([
      prisma.block.findMany({
        where: { blockerId: req.user!.id },
        select: { blockedId: true },
      }),
      prisma.block.findMany({
        where: { blockedId: req.user!.id },
        select: { blockerId: true },
      }),
    ]);
    const blocked = new Set([
      ...made.map((row) => row.blockedId),
      ...received.map((row) => row.blockerId),
    ]);
    const visibleIds = following
      .map((row) => row.followingId)
      .filter((id) => !blocked.has(id));

    if (visibleIds.length === 0) {
      res.setHeader("Cache-Control", "no-store");
      res.json([]);
      return;
    }

    const friendIds =
      scope === "friends"
        ? new Set(
            (
              await prisma.follow.findMany({
                where: {
                  followerId: { in: visibleIds },
                  followingId: req.user!.id,
                },
                select: { followerId: true },
              })
            ).map((row) => row.followerId),
          )
        : null;
    const feedIds = friendIds
      ? visibleIds.filter((id) => friendIds.has(id))
      : visibleIds;

    if (feedIds.length === 0) {
      res.setHeader("Cache-Control", "no-store");
      res.json([]);
      return;
    }

    const now = new Date();
    const dateFilter =
      when === "upcoming"
        ? { endDate: { gte: now } }
        : when === "past"
          ? { endDate: { lt: now } }
          : {};

    const trips = await prisma.trip.findMany({
      where: {
        userId: { in: feedIds },
        visibility: "FOLLOWERS",
        ...dateFilter,
      },
      orderBy: [
        { updateAt: { sort: "desc", nulls: "last" } },
        { createAt: "desc" },
      ],
      take: 40,
      select: feedTripSelect,
    });

    res.setHeader("Cache-Control", "no-store");
    res.json(
      trips.map((trip) => ({
        ...trip,
        startDate: trip.startDate.toISOString(),
        endDate: trip.endDate.toISOString(),
        createAt: trip.createAt.toISOString(),
        updateAt: trip.updateAt?.toISOString() ?? null,
      })),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load following feed" });
  }
});

export default router;
