import { Router, type Response } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import {
  MANAGE_ROLES,
  READ_ROLES,
  tripMemberFilter,
} from "../lib/trip-access.js";
import {
  addTripMemberSchema,
  parseBody,
  updateTripMemberSchema,
} from "../lib/validation.js";
import { recordTripEvent } from "../lib/trip-events.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

const ROLE_ORDER: Record<string, number> = {
  OWNER: 0,
  EDITOR: 1,
  VIEWER: 2,
};

async function notifyMemberAccess(input: {
  userId: string;
  tripId: string;
  actorId: string;
  type: "TRIP_ROLE_CHANGED" | "TRIP_REMOVED";
}) {
  if (input.userId === input.actorId) return;

  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { notifyTripInvites: true },
    });
    if (!user?.notifyTripInvites) return;

    const existing = await prisma.notification.findFirst({
      where: {
        userId: input.userId,
        actorId: input.actorId,
        type: input.type,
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
          type: input.type,
          tripId: input.tripId,
        },
      });
    }
  } catch (e) {
    console.error("Failed to notify member access change:", e);
  }
}

function displayName(user: {
  name: string | null;
  username: string | null;
  email: string;
}) {
  return user.name?.trim() || user.username || user.email;
}

const memberSelect = {
  id: true,
  role: true,
  createAt: true,
  user: {
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      username: true,
    },
  },
} as const;

async function loadTrip(
  req: AuthRequest,
  res: Response,
  roles: readonly ("OWNER" | "EDITOR" | "VIEWER")[],
) {
  const tripId = req.params.tripId as string;
  const trip = await prisma.trip.findFirst({
    where: {
      id: tripId,
      ...(req.user!.role === "ADMIN"
        ? {}
        : tripMemberFilter(req.user!.id, [...roles])),
    },
    select: { id: true },
  });
  if (!trip) {
    res.status(404).json({ error: "Trip not found" });
    return null;
  }
  return trip;
}

// GET /api/trips/:tripId/members – anyone on the trip can see the group
router.get("/", async (req: AuthRequest, res) => {
  try {
    const trip = await loadTrip(req, res, READ_ROLES);
    if (!trip) return;

    const members = await prisma.tripMember.findMany({
      where: { tripId: trip.id },
      select: memberSelect,
    });
    members.sort(
      (left, right) =>
        (ROLE_ORDER[left.role] ?? 9) - (ROLE_ORDER[right.role] ?? 9) ||
        left.user.email.localeCompare(right.user.email),
    );
    res.json(members);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load trip members" });
  }
});

// POST /api/trips/:tripId/members – owner adds an existing account
router.post("/", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(addTripMemberSchema, req, res);
    if (!body) return;

    const trip = await loadTrip(req, res, MANAGE_ROLES);
    if (!trip) return;

    const identifier = body.email ?? body.username ?? "";
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier },
          { username: identifier },
        ],
      },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        username: true,
        notifyTripInvites: true,
      },
    });
    if (!user) {
      res.status(404).json({
        error:
          "No Musafir-Go account matches that email or username. Ask them to sign up first.",
      });
      return;
    }

    const existing = await prisma.tripMember.findUnique({
      where: { tripId_userId: { tripId: trip.id, userId: user.id } },
      select: { id: true },
    });
    if (existing) {
      res.status(409).json({ error: "That person is already on the trip" });
      return;
    }

    const member = await prisma.tripMember.create({
      data: {
        tripId: trip.id,
        userId: user.id,
        role: body.role,
      },
      select: memberSelect,
    });

    try {
      if (user.notifyTripInvites) {
        await prisma.notification.upsert({
          where: {
            userId_actorId_type_tripId: {
              userId: user.id,
              actorId: req.user!.id,
              type: "TRIP_ADDED",
              tripId: trip.id,
            },
          },
          create: {
            userId: user.id,
            actorId: req.user!.id,
            type: "TRIP_ADDED",
            tripId: trip.id,
          },
          update: {},
        });
      }
    } catch (notificationError) {
      // Membership is the source of truth; the notification is best-effort.
      console.error("Failed to create trip-member notification:", notificationError);
    }

    void recordTripEvent({
      tripId: trip.id,
      actorId: req.user!.id,
      type: "MEMBER_ADDED",
      metadata: {
        memberName: displayName(user),
        role: body.role,
      },
    });

    res.status(201).json(member);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to add trip member" });
  }
});

// PATCH /api/trips/:tripId/members/:memberId – owner changes a role
router.patch("/:memberId", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(updateTripMemberSchema, req, res);
    if (!body) return;

    const trip = await loadTrip(req, res, MANAGE_ROLES);
    if (!trip) return;

    const existing = await prisma.tripMember.findFirst({
      where: { id: req.params.memberId as string, tripId: trip.id },
      select: {
        id: true,
        role: true,
        user: { select: { name: true, username: true, email: true } },
      },
    });
    if (!existing) {
      res.status(404).json({ error: "Trip member not found" });
      return;
    }
    if (existing.role === "OWNER") {
      res.status(400).json({ error: "The trip owner's role cannot be changed" });
      return;
    }

    const member = await prisma.tripMember.update({
      where: { id: existing.id },
      data: { role: body.role },
      select: memberSelect,
    });

    void notifyMemberAccess({
      userId: member.user.id,
      tripId: trip.id,
      actorId: req.user!.id,
      type: "TRIP_ROLE_CHANGED",
    });

    void recordTripEvent({
      tripId: trip.id,
      actorId: req.user!.id,
      type: "ROLE_CHANGED",
      metadata: {
        memberName: displayName(existing.user),
        fromRole: existing.role,
        toRole: body.role,
      },
    });

    res.json(member);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update trip member" });
  }
});

// DELETE /api/trips/:tripId/members/:memberId – owner removes, member leaves
router.delete("/:memberId", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const member = await prisma.tripMember.findFirst({
      where: { id: req.params.memberId as string, tripId },
      select: {
        id: true,
        userId: true,
        role: true,
        user: { select: { name: true, username: true, email: true } },
      },
    });
    if (!member) {
      res.status(404).json({ error: "Trip member not found" });
      return;
    }

    if (member.role === "OWNER") {
      res.status(400).json({
        error: "The owner cannot leave. Delete the trip instead.",
      });
      return;
    }

    const isAdmin = req.user!.role === "ADMIN";
    if (!isAdmin && member.userId !== req.user!.id) {
      const requester = await prisma.tripMember.findUnique({
        where: { tripId_userId: { tripId, userId: req.user!.id } },
        select: { role: true },
      });
      if (requester?.role !== "OWNER") {
        res.status(403).json({ error: "Only the owner can remove members" });
        return;
      }
    }

    await prisma.tripMember.delete({ where: { id: member.id } });

    try {
      await prisma.notification.deleteMany({
        where: {
          userId: member.userId,
          tripId,
          type: {
            in: [
              "TRIP_ADDED",
              "TRIP_ROLE_CHANGED",
              "TRIP_COMMENT",
              "TRIP_SHARED",
            ],
          },
        },
      });
    } catch (notificationError) {
      console.error("Failed to remove trip-member notification:", notificationError);
    }

    void notifyMemberAccess({
      userId: member.userId,
      tripId,
      actorId: req.user!.id,
      type: "TRIP_REMOVED",
    });

    void recordTripEvent({
      tripId,
      actorId: req.user!.id,
      type: "MEMBER_REMOVED",
      metadata: {
        memberName: displayName(member.user),
        left: member.userId === req.user!.id,
      },
    });

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to remove trip member" });
  }
});

export default router;
