import { Router } from "express";
import {
  getRefreshTokenFromRequest,
  requireAuth,
  type AuthRequest,
} from "../middleware/auth.js";
import { clearAuthCookies } from "../lib/auth-cookies.js";
import { prisma } from "../lib/prisma.js";
import { serializeBudget, serializeExpense } from "../lib/serializers.js";
import { tripMemberFilter } from "../lib/trip-access.js";
import { deleteStoredObjects } from "../services/object-storage.js";
import { hashPassword, verifyPassword } from "../services/password.js";
import { hashRefreshToken } from "../services/tokens.js";
import { ensureUsername } from "../lib/username.js";
import {
  changePasswordSchema,
  deleteAccountSchema,
  parseBody,
  updateProfileSchema,
} from "../lib/validation.js";

const router = Router();

const userSelect = {
  id: true,
  email: true,
  name: true,
  username: true,
  discoverable: true,
  image: true,
  homeCity: true,
  timezone: true,
  preferredCurrency: true,
  autoConvertCurrency: true,
  notifyFollows: true,
  notifyTripShares: true,
  notifyTripInvites: true,
  notifyTripComments: true,
  prayerMethod: true,
  asrSchool: true,
  highLatitudeRule: true,
  role: true,
  createdAt: true,
  emailVerified: true,
  passwordHash: true,
} as const;

function isValidTimezone(value: string) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function serializeUser(
  user: {
    id: string;
    email: string;
    name: string | null;
    username: string | null;
    discoverable: boolean;
    image: string | null;
    homeCity: string | null;
    timezone: string | null;
    preferredCurrency: string | null;
    autoConvertCurrency: boolean;
    notifyFollows: boolean;
    notifyTripShares: boolean;
    notifyTripInvites: boolean;
    notifyTripComments: boolean;
    prayerMethod: number;
    asrSchool: number;
    highLatitudeRule: number | null;
    role: "USER" | "ADMIN";
    createdAt: Date;
    emailVerified: Date | null;
    passwordHash: string | null;
  },
) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    username: user.username,
    discoverable: user.discoverable,
    image: user.image,
    homeCity: user.homeCity,
    timezone: user.timezone,
    preferredCurrency: user.preferredCurrency,
    autoConvertCurrency: user.autoConvertCurrency,
    notifyFollows: user.notifyFollows,
    notifyTripShares: user.notifyTripShares,
    notifyTripInvites: user.notifyTripInvites,
    notifyTripComments: user.notifyTripComments,
    prayerMethod: user.prayerMethod,
    asrSchool: user.asrSchool,
    highLatitudeRule: user.highLatitudeRule,
    role: user.role,
    createAt: user.createdAt.toISOString(),
    emailVerified: user.emailVerified?.toISOString() ?? null,
    hasPassword: Boolean(user.passwordHash),
  };
}

async function buildProfileResponse(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: userSelect,
  });

  if (!user) return null;

  if (!user.username) {
    const username = await ensureUsername({
      id: user.id,
      name: user.name,
      email: user.email,
    });
    if (username) user.username = username;
  }

  const now = new Date();
  const [tripCount, activityCount, locationCount, upcomingTripCount] =
    await Promise.all([
      prisma.trip.count({ where: tripMemberFilter(userId) }),
      prisma.itineraryActivity.count({
        where: { trip: tripMemberFilter(userId) },
      }),
      prisma.location.count({ where: { trip: tripMemberFilter(userId) } }),
      prisma.trip.count({
        where: { ...tripMemberFilter(userId), endDate: { gte: now } },
      }),
    ]);

  return {
    ...serializeUser(user),
    stats: {
      trips: tripCount,
      activities: activityCount,
      locations: locationCount,
      upcomingTrips: upcomingTripCount,
    },
  };
}

router.get("/", requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = await buildProfileResponse(req.user!.id);
    if (!profile) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json(profile);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load profile" });
  }
});

// GET /api/auth/me/export – machine-readable copy of the account and trips.
router.get("/export", requireAuth, async (req: AuthRequest, res) => {
  try {
    const [
      account,
      trips,
      placeVerifications,
      followers,
      following,
      commentsAuthored,
      blocksMade,
      reportsMade,
      notifications,
    ] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.user!.id },
        select: {
          id: true,
          email: true,
          name: true,
          username: true,
          discoverable: true,
          image: true,
          homeCity: true,
          timezone: true,
          preferredCurrency: true,
          autoConvertCurrency: true,
          notifyFollows: true,
          notifyTripShares: true,
          notifyTripInvites: true,
          notifyTripComments: true,
          prayerMethod: true,
          asrSchool: true,
          highLatitudeRule: true,
          role: true,
          createdAt: true,
          emailVerified: true,
        },
      }),
      prisma.trip.findMany({
        where: tripMemberFilter(req.user!.id),
        orderBy: { startDate: "asc" },
        include: {
          locations: { orderBy: { order: "asc" } },
          activities: { orderBy: { startTime: "asc" } },
          expenses: { orderBy: { expenseDate: "asc" } },
          budget: true,
          suggestions: { orderBy: { createAt: "asc" } },
        },
      }),
      prisma.placeVerification.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "asc" },
      }),
      prisma.follow.findMany({
        where: { followingId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          createdAt: true,
          follower: {
            select: { id: true, username: true, name: true, image: true },
          },
        },
      }),
      prisma.follow.findMany({
        where: { followerId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          createdAt: true,
          following: {
            select: { id: true, username: true, name: true, image: true },
          },
        },
      }),
      prisma.tripComment.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          body: true,
          parentId: true,
          createdAt: true,
          updatedAt: true,
          trip: { select: { id: true, title: true } },
        },
      }),
      prisma.block.findMany({
        where: { blockerId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          createdAt: true,
          blocked: {
            select: { id: true, username: true, name: true },
          },
        },
      }),
      prisma.userReport.findMany({
        where: { reporterId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          reason: true,
          details: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          reported: {
            select: { id: true, username: true, name: true },
          },
        },
      }),
      prisma.notification.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          type: true,
          readAt: true,
          createdAt: true,
          actor: {
            select: { id: true, username: true, name: true },
          },
          trip: { select: { id: true, title: true } },
        },
      }),
    ]);

    if (!account) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const payload = {
      app: "Musafir-Go",
      exportVersion: 2,
      exportedAt: new Date().toISOString(),
      account,
      trips: trips.map((trip) => ({
        ...trip,
        expenses: trip.expenses.map(serializeExpense),
        budget: serializeBudget(trip.budget),
      })),
      placeVerifications,
      followers,
      following,
      commentsAuthored,
      blocksMade,
      reportsMade,
      notifications,
    };

    const filename = `musafir-go-export-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(JSON.stringify(payload, null, 2));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to export account data" });
  }
});

router.patch("/", requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(updateProfileSchema, req, res);
    if (!body) return;

    const data: {
      name?: string;
      username?: string;
      homeCity?: string | null;
      timezone?: string | null;
      preferredCurrency?: string | null;
      autoConvertCurrency?: boolean;
      notifyFollows?: boolean;
      notifyTripShares?: boolean;
      notifyTripInvites?: boolean;
      notifyTripComments?: boolean;
      discoverable?: boolean;
      prayerMethod?: number;
      asrSchool?: number;
      highLatitudeRule?: number | null;
      image?: string | null;
    } = {};

    if (body.name !== undefined) data.name = body.name;

    if (body.username !== undefined) {
      const taken = await prisma.user.findUnique({
        where: { username: body.username },
        select: { id: true },
      });
      if (taken && taken.id !== req.user!.id) {
        res.status(409).json({ error: "That username is already taken" });
        return;
      }
      data.username = body.username;
    }

    if (body.homeCity !== undefined) {
      data.homeCity = body.homeCity?.trim() || null;
    }

    if (body.timezone !== undefined) {
      const timezone = body.timezone?.trim() || null;
      if (timezone && !isValidTimezone(timezone)) {
        res.status(400).json({ error: "Invalid timezone" });
        return;
      }
      data.timezone = timezone;
    }

    if (body.preferredCurrency !== undefined) {
      data.preferredCurrency = body.preferredCurrency?.trim().toUpperCase() || null;
    }

    if (body.autoConvertCurrency !== undefined) {
      data.autoConvertCurrency = body.autoConvertCurrency;
    }

    if (body.notifyFollows !== undefined) {
      data.notifyFollows = body.notifyFollows;
    }

    if (body.notifyTripShares !== undefined) {
      data.notifyTripShares = body.notifyTripShares;
    }

    if (body.notifyTripInvites !== undefined) {
      data.notifyTripInvites = body.notifyTripInvites;
    }

    if (body.notifyTripComments !== undefined) {
      data.notifyTripComments = body.notifyTripComments;
    }

    if (body.discoverable !== undefined) {
      data.discoverable = body.discoverable;
    }

    if (body.prayerMethod !== undefined) {
      data.prayerMethod = body.prayerMethod;
    }

    if (body.asrSchool !== undefined) {
      data.asrSchool = body.asrSchool;
    }

    if (body.highLatitudeRule !== undefined) {
      data.highLatitudeRule = body.highLatitudeRule;
    }

    if (body.image !== undefined) {
      const image = body.image?.trim() || null;
      if (image && !/^https?:\/\//.test(image)) {
        res.status(400).json({ error: "Invalid profile image URL" });
        return;
      }
      data.image = image;
    }

    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: "No profile fields to update" });
      return;
    }

    try {
      await prisma.user.update({
        where: { id: req.user!.id },
        data,
      });
    } catch (e) {
      // A second tab can claim the handle between the check above and the write.
      if ((e as { code?: string }).code === "P2002") {
        res.status(409).json({ error: "That username is already taken" });
        return;
      }
      throw e;
    }

    const profile = await buildProfileResponse(req.user!.id);
    if (!profile) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json(profile);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

router.post("/password", requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(changePasswordSchema, req, res);
    if (!body) return;

    const { currentPassword, newPassword, refreshToken } = body;

    if (currentPassword === newPassword) {
      res.status(400).json({
        error: "New password must be different from the current password.",
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { passwordHash: true },
    });

    if (!user?.passwordHash) {
      res.status(400).json({
        error:
          "This account uses Google or Facebook sign-in and does not have a password.",
      });
      return;
    }

    const validCurrent = await verifyPassword(
      currentPassword,
      user.passwordHash,
    );
    if (!validCurrent) {
      res.status(401).json({ error: "Current password is incorrect." });
      return;
    }

    await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        passwordHash: await hashPassword(newPassword),
        tokenVersion: { increment: 1 },
      },
    });

    // Revoke refresh sessions on other devices. The current device's refresh
    // token is kept so the user is not immediately signed out everywhere.
    const currentRefreshToken =
      refreshToken ?? getRefreshTokenFromRequest(req);
    await prisma.session.deleteMany({
      where: {
        userId: req.user!.id,
        ...(currentRefreshToken
          ? { refreshTokenHash: { not: hashRefreshToken(currentRefreshToken) } }
          : {}),
      },
    });

    res.json({ success: true, sessionsRevoked: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to change password" });
  }
});

// Permanently delete the signed-in account and all related trip data.
router.delete("/", requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(deleteAccountSchema, req, res);
    if (!body) return;

    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (user.passwordHash) {
      if (!body.password) {
        res.status(400).json({
          error: "Enter your password to delete your account.",
        });
        return;
      }
      const validPassword = await verifyPassword(
        body.password,
        user.passwordHash,
      );
      if (!validPassword) {
        res.status(401).json({ error: "Password is incorrect." });
        return;
      }
    }

    // Sessions, accounts, trips, suggestions, expenses and tokens cascade.
    const photos = await prisma.tripPhoto.findMany({
      where: {
        OR: [{ userId: user.id }, { trip: { userId: user.id } }],
      },
      select: { key: true },
    });
    await prisma.enrichmentJob.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
    void deleteStoredObjects(photos.map((photo) => photo.key));
    clearAuthCookies(res);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete account" });
  }
});

export default router;
