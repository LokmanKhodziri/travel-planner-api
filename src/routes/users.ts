import { Router, type Response } from "express";
import {
  optionalAuth,
  requireAuth,
  type AuthRequest,
} from "../middleware/auth.js";
import { followLimit, userSearchLimit } from "../middleware/rate-limit.js";
import { prisma } from "../lib/prisma.js";
import { normalizeUsername } from "../lib/username.js";

const router = Router();

const publicUserSelect = {
  id: true,
  username: true,
  name: true,
  image: true,
  homeCity: true,
  createdAt: true,
} as const;

type PublicUserRow = {
  id: string;
  username: string | null;
  name: string | null;
  image: string | null;
  homeCity: string | null;
  createdAt: Date;
};

function serializeUser(user: PublicUserRow) {
  return {
    id: user.id,
    username: user.username ?? "",
    name: user.name,
    image: user.image,
    homeCity: user.homeCity,
    createAt: user.createdAt.toISOString(),
  };
}

/**
 * Add the viewer's relationship to each result without exposing emails or
 * making one query per user.
 */
async function withFollowState<
  T extends { id: string; username: string; name: string | null; image: string | null; homeCity: string | null; createAt: string },
>(users: T[], viewerId?: string) {
  if (!viewerId || users.length === 0) {
    return users.map((user) => ({
      ...user,
      isFollowing: false,
      followsYou: false,
    }));
  }

  const ids = users.map((user) => user.id);
  const [outgoing, incoming] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: viewerId, followingId: { in: ids } },
      select: { followingId: true },
    }),
    prisma.follow.findMany({
      where: { followingId: viewerId, followerId: { in: ids } },
      select: { followerId: true },
    }),
  ]);

  const following = new Set(outgoing.map((row) => row.followingId));
  const followers = new Set(incoming.map((row) => row.followerId));

  return users.map((user) => ({
    ...user,
    isFollowing: following.has(user.id),
    followsYou: followers.has(user.id),
  }));
}

async function findPublicUser(username: string) {
  if (!username) return null;
  return prisma.user.findUnique({
    where: { username },
    select: publicUserSelect,
  });
}

// GET /api/users/search?q=... – signed-in discovery by username or name.
router.get("/search", requireAuth, userSearchLimit, async (req: AuthRequest, res) => {
  try {
    const query = String(req.query.q ?? "").trim();
    if (query.length < 2) {
      res.json([]);
      return;
    }

    const users = await prisma.user.findMany({
      where: {
        id: { not: req.user!.id },
        username: { not: null },
        discoverable: true,
        OR: [
          { username: { contains: query.toLowerCase(), mode: "insensitive" } },
          { name: { contains: query, mode: "insensitive" } },
        ],
      },
      select: publicUserSelect,
      orderBy: { username: "asc" },
      take: 20,
    });

    const serialized = await withFollowState(
      users.map(serializeUser),
      req.user!.id,
    );
    res.json(serialized);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to search travelers" });
  }
});

// GET /api/users/:username – public profile, optionally enriched for viewers.
router.get("/:username", optionalAuth, async (req: AuthRequest, res) => {
  try {
    const user = await findPublicUser(
      normalizeUsername(String(req.params.username ?? "")),
    );
    if (!user) {
      res.status(404).json({ error: "Traveler not found" });
      return;
    }

    const [followers, following] = await Promise.all([
      prisma.follow.count({ where: { followingId: user.id } }),
      prisma.follow.count({ where: { followerId: user.id } }),
    ]);

    let isFollowing = false;
    let followsYou = false;
    if (req.user && req.user.id !== user.id) {
      const [outgoing, incoming] = await Promise.all([
        prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        }),
        prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: user.id,
              followingId: req.user.id,
            },
          },
          select: { followerId: true },
        }),
      ]);
      isFollowing = Boolean(outgoing);
      followsYou = Boolean(incoming);
    }

    res.json({
      ...serializeUser(user),
      counts: { followers, following },
      isFollowing,
      followsYou,
      isMutual: isFollowing && followsYou,
      isSelf: req.user?.id === user.id,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load traveler" });
  }
});

async function listRelations(
  req: AuthRequest,
  res: Response,
  direction: "followers" | "following",
) {
  const user = await findPublicUser(
    normalizeUsername(String(req.params.username ?? "")),
  );
  if (!user) {
    res.status(404).json({ error: "Traveler not found" });
    return;
  }

  const people =
    direction === "followers"
      ? (
          await prisma.follow.findMany({
            where: { followingId: user.id },
            select: { follower: { select: publicUserSelect } },
            orderBy: { createdAt: "desc" },
            take: 100,
          })
        ).map((row) => row.follower)
      : (
          await prisma.follow.findMany({
            where: { followerId: user.id },
            select: { following: { select: publicUserSelect } },
            orderBy: { createdAt: "desc" },
            take: 100,
          })
        ).map((row) => row.following);

  res.json(
    await withFollowState(people.map(serializeUser), req.user?.id),
  );
}

// GET /api/users/:username/followers
router.get("/:username/followers", optionalAuth, async (req: AuthRequest, res) => {
  try {
    await listRelations(req, res, "followers");
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load followers" });
  }
});

// GET /api/users/:username/following
router.get("/:username/following", optionalAuth, async (req: AuthRequest, res) => {
  try {
    await listRelations(req, res, "following");
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load following" });
  }
});

// POST /api/users/:username/follow – one-way follow.
router.post(
  "/:username/follow",
  requireAuth,
  followLimit,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (user.id === req.user!.id) {
        res.status(400).json({ error: "You cannot follow yourself" });
        return;
      }

      await prisma.follow.upsert({
        where: {
          followerId_followingId: {
            followerId: req.user!.id,
            followingId: user.id,
          },
        },
        create: { followerId: req.user!.id, followingId: user.id },
        update: {},
      });

      try {
        await prisma.notification.upsert({
          where: {
            userId_actorId_type: {
              userId: user.id,
              actorId: req.user!.id,
              type: "FOLLOW",
            },
          },
          create: {
            userId: user.id,
            actorId: req.user!.id,
            type: "FOLLOW",
          },
          update: {},
        });
      } catch (notificationError) {
        // Notifications are best-effort; the follow itself must succeed.
        console.error("Failed to create follow notification:", notificationError);
      }

      const followers = await prisma.follow.count({
        where: { followingId: user.id },
      });
      res.json({ following: true, followers });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to follow traveler" });
    }
  },
);

// DELETE /api/users/:username/follow – unfollow.
router.delete(
  "/:username/follow",
  requireAuth,
  followLimit,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }

      await prisma.follow.deleteMany({
        where: { followerId: req.user!.id, followingId: user.id },
      });

      try {
        await prisma.notification.deleteMany({
          where: {
            userId: user.id,
            actorId: req.user!.id,
            type: "FOLLOW",
          },
        });
      } catch (notificationError) {
        console.error("Failed to remove follow notification:", notificationError);
      }

      const followers = await prisma.follow.count({
        where: { followingId: user.id },
      });
      res.json({ following: false, followers });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to unfollow traveler" });
    }
  },
);

export default router;
