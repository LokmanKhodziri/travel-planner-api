import { Router, type Response } from "express";
import {
  optionalAuth,
  requireAuth,
  type AuthRequest,
} from "../middleware/auth.js";
import {
  blockLimit,
  commentLimit,
  duplicateTripLimit,
  followLimit,
  reportLimit,
  userSearchLimit,
} from "../middleware/rate-limit.js";
import { prisma } from "../lib/prisma.js";
import { normalizeUsername } from "../lib/username.js";
import {
  createTripCopy,
  duplicateTripInclude,
} from "../lib/duplicate-trip.js";
import {
  createTripCommentSchema,
  parseBody,
  reportUserSchema,
} from "../lib/validation.js";
import {
  commentSelect,
  notifyCommentRecipient,
  notifyTripOwner,
  serializeComment,
} from "../lib/trip-comments.js";

const router = Router();

const publicUserSelect = {
  id: true,
  username: true,
  name: true,
  image: true,
  homeCity: true,
  createdAt: true,
} as const;

const followerTripSummarySelect = {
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
  _count: { select: { locations: true, activities: true } },
} as const;

const followerTripDetailSelect = {
  id: true,
  title: true,
  description: true,
  imageUrl: true,
  imageCredit: true,
  imageCreditUrl: true,
  startDate: true,
  endDate: true,
  isDraft: true,
  destinationCity: true,
  timeZone: true,
  locations: {
    orderBy: { order: "asc" },
    select: {
      id: true,
      locationTitle: true,
      latitude: true,
      longitude: true,
      order: true,
    },
  },
  activities: {
    orderBy: { startTime: "asc" },
    select: {
      id: true,
      title: true,
      description: true,
      address: true,
      latitude: true,
      longitude: true,
      startTime: true,
      endTime: true,
      order: true,
    },
  },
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

/** All accounts hidden from this viewer, in either block direction. */
async function blockedUserIds(viewerId: string) {
  const [made, received] = await Promise.all([
    prisma.block.findMany({
      where: { blockerId: viewerId },
      select: { blockedId: true },
    }),
    prisma.block.findMany({
      where: { blockedId: viewerId },
      select: { blockerId: true },
    }),
  ]);
  return new Set([
    ...made.map((row) => row.blockedId),
    ...received.map((row) => row.blockerId),
  ]);
}

async function isBlockedBetween(leftId: string, rightId: string) {
  const count = await prisma.block.count({
    where: {
      OR: [
        { blockerId: leftId, blockedId: rightId },
        { blockerId: rightId, blockedId: leftId },
      ],
    },
  });
  return count > 0;
}

async function loadFollowerTrip(
  req: AuthRequest,
  res: Response,
  username: string,
  tripId: string,
) {
  const user = await findPublicUser(normalizeUsername(username));
  if (!user) {
    res.status(404).json({ error: "Traveler not found" });
    return null;
  }
  if (
    req.user!.id !== user.id &&
    (await isBlockedBetween(req.user!.id, user.id))
  ) {
    res.status(404).json({ error: "Trip not found" });
    return null;
  }
  if (req.user!.id !== user.id) {
    const follows = await prisma.follow.findUnique({
      where: {
        followerId_followingId: {
          followerId: req.user!.id,
          followingId: user.id,
        },
      },
      select: { followerId: true },
    });
    if (!follows) {
      res.status(404).json({ error: "Trip not found" });
      return null;
    }
  }

  const trip = await prisma.trip.findFirst({
    where: {
      id: tripId,
      userId: user.id,
      visibility: "FOLLOWERS",
    },
    select: { id: true, userId: true },
  });
  if (!trip) {
    res.status(404).json({ error: "Trip not found" });
    return null;
  }
  return { user, trip };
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
        id: { notIn: [req.user!.id, ...(await blockedUserIds(req.user!.id))] },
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

// GET /api/users/blocks – accounts this viewer has blocked.
router.get("/blocks", requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await prisma.block.findMany({
      where: { blockerId: req.user!.id },
      orderBy: { createdAt: "desc" },
      select: {
        createdAt: true,
        blocked: { select: publicUserSelect },
      },
    });

    res.json(
      rows.map((row) => ({
        ...serializeUser(row.blocked),
        blockedAt: row.createdAt.toISOString(),
      })),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load blocked travelers" });
  }
});

// GET /api/users/suggestions – friends-of-friends the viewer may know.
router.get(
  "/suggestions",
  requireAuth,
  userSearchLimit,
  async (req: AuthRequest, res) => {
    try {
      const following = await prisma.follow.findMany({
        where: { followerId: req.user!.id },
        select: { followingId: true },
      });
      const followingIds = following.map((row) => row.followingId);
      if (followingIds.length === 0) {
        res.json([]);
        return;
      }

      const blocked = await blockedUserIds(req.user!.id);
      const excluded = new Set([
        req.user!.id,
        ...followingIds,
        ...blocked,
      ]);

      const grouped = await prisma.follow.groupBy({
        by: ["followingId"],
        where: {
          followerId: { in: followingIds },
          followingId: { notIn: [...excluded] },
        },
        _count: { followingId: true },
        orderBy: { _count: { followingId: "desc" } },
        take: 20,
      });

      const ids = grouped.map((row) => row.followingId);
      if (ids.length === 0) {
        res.json([]);
        return;
      }

      const users = await prisma.user.findMany({
        where: {
          id: { in: ids },
          username: { not: null },
          discoverable: true,
        },
        select: publicUserSelect,
      });
      const byId = new Map(users.map((user) => [user.id, user]));

      res.json(
        grouped.flatMap((row) => {
          const user = byId.get(row.followingId);
          if (!user) return [];
          return [
            {
              ...serializeUser(user),
              mutualCount: row._count.followingId,
            },
          ];
        }),
      );
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load suggestions" });
    }
  },
);

// DELETE /api/users/followers/:username – remove someone from your followers.
router.delete(
  "/followers/:username",
  requireAuth,
  followLimit,
  async (req: AuthRequest, res) => {
    try {
      const follower = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!follower) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }

      await prisma.follow.deleteMany({
        where: {
          followerId: follower.id,
          followingId: req.user!.id,
        },
      });

      try {
        await Promise.all([
          prisma.notification.deleteMany({
            where: {
              userId: req.user!.id,
              actorId: follower.id,
              type: "FOLLOW",
            },
          }),
          // They should not keep links to plans shared with followers.
          prisma.notification.deleteMany({
            where: {
              userId: follower.id,
              actorId: req.user!.id,
              type: "TRIP_SHARED",
            },
          }),
        ]);
      } catch (notificationError) {
        console.error("Failed to clean follower notifications:", notificationError);
      }

      const followers = await prisma.follow.count({
        where: { followingId: req.user!.id },
      });
      res.json({ removed: true, followers });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to remove follower" });
    }
  },
);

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

    if (
      req.user &&
      req.user.id !== user.id &&
      (await isBlockedBetween(req.user.id, user.id))
    ) {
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

  const blocked = req.user
    ? await blockedUserIds(req.user.id)
    : new Set<string>();
  const visible = people.filter((person) => !blocked.has(person.id));

  res.json(
    await withFollowState(visible.map(serializeUser), req.user?.id),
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

// GET /api/users/:username/trips – plans the owner shared with followers.
router.get("/:username/trips", requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await findPublicUser(
      normalizeUsername(String(req.params.username ?? "")),
    );
    if (!user) {
      res.status(404).json({ error: "Traveler not found" });
      return;
    }
    if (
      req.user!.id !== user.id &&
      (await isBlockedBetween(req.user!.id, user.id))
    ) {
      res.status(404).json({ error: "Traveler not found" });
      return;
    }

    const isSelf = req.user!.id === user.id;
    const follows =
      !isSelf &&
      Boolean(
        await prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user!.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        }),
      );

    if (!isSelf && !follows) {
      res.setHeader("Cache-Control", "no-store");
      res.json({
        canView: false,
        isFollowing: false,
        isSelf: false,
        trips: [],
      });
      return;
    }

    const trips = await prisma.trip.findMany({
      where: { userId: user.id, visibility: "FOLLOWERS" },
      orderBy: [{ startDate: "asc" }],
      select: followerTripSummarySelect,
    });

    res.setHeader("Cache-Control", "no-store");
    res.json({
      canView: true,
      isFollowing: follows,
      isSelf,
      trips: trips.map((trip) => ({
        ...trip,
        createAt: trip.createAt.toISOString(),
        updateAt: trip.updateAt?.toISOString() ?? null,
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load shared plans" });
  }
});

// GET /api/users/:username/trips/:tripId – read-only follower itinerary.
router.get(
  "/:username/trips/:tripId",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (
        req.user!.id !== user.id &&
        (await isBlockedBetween(req.user!.id, user.id))
      ) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      if (req.user!.id !== user.id) {
        const follows = await prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user!.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        });
        if (!follows) {
          res.status(404).json({ error: "Trip not found" });
          return;
        }
      }

      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.tripId as string,
          userId: user.id,
          visibility: "FOLLOWERS",
        },
        select: followerTripDetailSelect,
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      res.setHeader("Cache-Control", "no-store");
      res.json(trip);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load shared plan" });
    }
  },
);

// POST /api/users/:username/trips/:tripId/copy – copy a follower-shared plan.
router.post(
  "/:username/trips/:tripId/copy",
  requireAuth,
  duplicateTripLimit,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (
        req.user!.id !== user.id &&
        (await isBlockedBetween(req.user!.id, user.id))
      ) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      if (req.user!.id !== user.id) {
        const follows = await prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user!.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        });
        if (!follows) {
          res.status(404).json({ error: "Trip not found" });
          return;
        }
      }

      const source = await prisma.trip.findFirst({
        where: {
          id: req.params.tripId as string,
          userId: user.id,
          visibility: "FOLLOWERS",
        },
        include: duplicateTripInclude,
      });
      if (!source) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      const duplicate = await createTripCopy(source, req.user!.id);
      res.status(201).json(duplicate);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to copy the trip" });
    }
  },
);

// GET /api/users/:username/trips/:tripId/comments – follower-visible comments.
router.get(
  "/:username/trips/:tripId/comments",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (
        req.user!.id !== user.id &&
        (await isBlockedBetween(req.user!.id, user.id))
      ) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      if (req.user!.id !== user.id) {
        const follows = await prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user!.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        });
        if (!follows) {
          res.status(404).json({ error: "Trip not found" });
          return;
        }
      }

      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.tripId as string,
          userId: user.id,
          visibility: "FOLLOWERS",
        },
        select: { id: true, userId: true },
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      const comments = await prisma.tripComment.findMany({
        where: { tripId: trip.id },
        orderBy: { createdAt: "asc" },
        take: 100,
        select: commentSelect,
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        comments.map((comment) =>
          serializeComment(comment, {
            viewerId: req.user!.id,
            ownerId: trip.userId,
            isAdmin: req.user!.role === "ADMIN",
          }),
        ),
      );
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load comments" });
    }
  },
);

// POST /api/users/:username/trips/:tripId/comments – comment as a follower.
router.post(
  "/:username/trips/:tripId/comments",
  requireAuth,
  commentLimit,
  async (req: AuthRequest, res) => {
    try {
      const body = parseBody(createTripCommentSchema, req, res);
      if (!body) return;

      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (
        req.user!.id !== user.id &&
        (await isBlockedBetween(req.user!.id, user.id))
      ) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      if (req.user!.id !== user.id) {
        const follows = await prisma.follow.findUnique({
          where: {
            followerId_followingId: {
              followerId: req.user!.id,
              followingId: user.id,
            },
          },
          select: { followerId: true },
        });
        if (!follows) {
          res.status(404).json({ error: "Trip not found" });
          return;
        }
      }

      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.tripId as string,
          userId: user.id,
          visibility: "FOLLOWERS",
        },
        select: { id: true, userId: true },
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      let parentId: string | null = null;
      let parentUserId: string | null = null;
      if (body.parentId) {
        const parent = await prisma.tripComment.findFirst({
          where: { id: body.parentId, tripId: trip.id },
          select: { id: true, userId: true, parentId: true },
        });
        if (!parent) {
          res.status(400).json({ error: "Parent comment not found" });
          return;
        }
        parentId = parent.parentId ?? parent.id;
        parentUserId = parent.userId;
      }

      const comment = await prisma.tripComment.create({
        data: {
          tripId: trip.id,
          userId: req.user!.id,
          body: body.body,
          parentId,
        },
        select: commentSelect,
      });

      void notifyTripOwner({
        tripId: trip.id,
        ownerId: trip.userId,
        actorId: req.user!.id,
      }).catch((notificationError) => {
        console.error("Failed to notify trip owner:", notificationError);
      });

      if (parentUserId && parentUserId !== trip.userId) {
        void notifyCommentRecipient({
          userId: parentUserId,
          tripId: trip.id,
          actorId: req.user!.id,
        }).catch((notificationError) => {
          console.error("Failed to notify parent author:", notificationError);
        });
      }

      res.status(201).json(
        serializeComment(comment, {
          viewerId: req.user!.id,
          ownerId: trip.userId,
          isAdmin: req.user!.role === "ADMIN",
        }),
      );
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to post comment" });
    }
  },
);

// PATCH /api/users/:username/trips/:tripId/comments/:commentId – edit own comment.
router.patch(
  "/:username/trips/:tripId/comments/:commentId",
  requireAuth,
  commentLimit,
  async (req: AuthRequest, res) => {
    try {
      const body = parseBody(createTripCommentSchema, req, res);
      if (!body) return;

      const access = await loadFollowerTrip(
        req,
        res,
        String(req.params.username ?? ""),
        String(req.params.tripId ?? ""),
      );
      if (!access) return;
      const { trip } = access;

      const comment = await prisma.tripComment.findFirst({
        where: {
          id: req.params.commentId as string,
          tripId: trip.id,
        },
        select: { id: true, userId: true },
      });
      if (!comment) {
        res.status(404).json({ error: "Comment not found" });
        return;
      }
      if (comment.userId !== req.user!.id) {
        res.status(403).json({ error: "You can only edit your own comment" });
        return;
      }

      const updated = await prisma.tripComment.update({
        where: { id: comment.id },
        data: { body: body.body },
        select: commentSelect,
      });
      res.json(
        serializeComment(updated, {
          viewerId: req.user!.id,
          ownerId: trip.userId,
          isAdmin: req.user!.role === "ADMIN",
        }),
      );
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to update comment" });
    }
  },
);

// DELETE /api/users/:username/trips/:tripId/comments/:commentId – author or owner.
router.delete(
  "/:username/trips/:tripId/comments/:commentId",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const access = await loadFollowerTrip(
        req,
        res,
        String(req.params.username ?? ""),
        String(req.params.tripId ?? ""),
      );
      if (!access) return;
      const { trip } = access;

      const comment = await prisma.tripComment.findFirst({
        where: {
          id: req.params.commentId as string,
          tripId: trip.id,
        },
        select: { id: true, userId: true },
      });
      if (!comment) {
        res.status(404).json({ error: "Comment not found" });
        return;
      }

      const isAuthor = comment.userId === req.user!.id;
      const isOwner = trip.userId === req.user!.id;
      if (!isAuthor && !isOwner && req.user!.role !== "ADMIN") {
        res.status(403).json({ error: "You cannot delete this comment" });
        return;
      }

      await prisma.tripComment.delete({ where: { id: comment.id } });
      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to delete comment" });
    }
  },
);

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
      if (await isBlockedBetween(req.user!.id, user.id)) {
        res.status(403).json({ error: "You cannot follow this traveler" });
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
        const recipient = await prisma.user.findUnique({
          where: { id: user.id },
          select: { notifyFollows: true },
        });
        if (recipient?.notifyFollows) {
          const existing = await prisma.notification.findFirst({
            where: {
              userId: user.id,
              actorId: req.user!.id,
              type: "FOLLOW",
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
                userId: user.id,
                actorId: req.user!.id,
                type: "FOLLOW",
              },
            });
          }
        }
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
        await Promise.all([
          prisma.notification.deleteMany({
            where: {
              userId: user.id,
              actorId: req.user!.id,
              type: "FOLLOW",
            },
          }),
          // A follower stops seeing plans shared by the person they unfollow.
          prisma.notification.deleteMany({
            where: {
              userId: req.user!.id,
              actorId: user.id,
              type: "TRIP_SHARED",
            },
          }),
        ]);
      } catch (notificationError) {
        console.error("Failed to remove follow notifications:", notificationError);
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

// POST /api/users/:username/block – hide each other from social features.
router.post(
  "/:username/block",
  requireAuth,
  blockLimit,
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
        res.status(400).json({ error: "You cannot block yourself" });
        return;
      }

      await prisma.$transaction([
        prisma.block.upsert({
          where: {
            blockerId_blockedId: {
              blockerId: req.user!.id,
              blockedId: user.id,
            },
          },
          create: { blockerId: req.user!.id, blockedId: user.id },
          update: {},
        }),
        prisma.follow.deleteMany({
          where: {
            OR: [
              { followerId: req.user!.id, followingId: user.id },
              { followerId: user.id, followingId: req.user!.id },
            ],
          },
        }),
        prisma.notification.deleteMany({
          where: {
            OR: [
              { userId: req.user!.id, actorId: user.id },
              { userId: user.id, actorId: req.user!.id },
            ],
          },
        }),
      ]);

      res.json({ blocked: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to block traveler" });
    }
  },
);

// DELETE /api/users/:username/block – undo a block.
router.delete(
  "/:username/block",
  requireAuth,
  blockLimit,
  async (req: AuthRequest, res) => {
    try {
      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }

      await prisma.block.deleteMany({
        where: { blockerId: req.user!.id, blockedId: user.id },
      });
      res.json({ blocked: false });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to unblock traveler" });
    }
  },
);

// POST /api/users/:username/report – send a private moderation report.
router.post(
  "/:username/report",
  requireAuth,
  reportLimit,
  async (req: AuthRequest, res) => {
    try {
      const body = parseBody(reportUserSchema, req, res);
      if (!body) return;

      const user = await findPublicUser(
        normalizeUsername(String(req.params.username ?? "")),
      );
      if (!user) {
        res.status(404).json({ error: "Traveler not found" });
        return;
      }
      if (user.id === req.user!.id) {
        res.status(400).json({ error: "You cannot report yourself" });
        return;
      }

      await prisma.userReport.upsert({
        where: {
          reporterId_reportedId_status: {
            reporterId: req.user!.id,
            reportedId: user.id,
            status: "OPEN",
          },
        },
        create: {
          reporterId: req.user!.id,
          reportedId: user.id,
          reason: body.reason,
          details: body.details ?? null,
        },
        update: {
          reason: body.reason,
          details: body.details ?? null,
        },
      });

      res.status(201).json({ reported: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to send report" });
    }
  },
);

export default router;
