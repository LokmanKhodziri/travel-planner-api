import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { placeVerificationLimit } from "../middleware/rate-limit.js";
import {
  parseBody,
  parseQuery,
  placeVerificationQuerySchema,
  placeVerificationSchema,
} from "../lib/validation.js";

const router = Router();

router.use(requireAuth);

interface VerificationRow {
  placeKey: string;
  userId: string;
  verdict: "CONFIRMED" | "REPORTED";
  createdAt: Date;
}

interface VerificationSummary {
  placeKey: string;
  confirmed: number;
  reported: number;
  lastConfirmedAt: Date | null;
  myVerdict: "CONFIRMED" | "REPORTED" | null;
}

function summarize(rows: VerificationRow[], currentUserId: string) {
  const byPlace = new Map<string, VerificationSummary>();

  for (const row of rows) {
    let summary = byPlace.get(row.placeKey);
    if (!summary) {
      summary = {
        placeKey: row.placeKey,
        confirmed: 0,
        reported: 0,
        lastConfirmedAt: null,
        myVerdict: null,
      };
      byPlace.set(row.placeKey, summary);
    }

    if (row.verdict === "CONFIRMED") {
      summary.confirmed += 1;
      if (!summary.lastConfirmedAt || row.createdAt > summary.lastConfirmedAt) {
        summary.lastConfirmedAt = row.createdAt;
      }
    } else {
      summary.reported += 1;
    }

    if (row.userId === currentUserId) {
      summary.myVerdict = row.verdict;
    }
  }

  return Array.from(byPlace.values()).map((summary) => ({
    ...summary,
    lastConfirmedAt: summary.lastConfirmedAt?.toISOString() ?? null,
  }));
}

// GET /api/places/verifications?keys=key1,key2
router.get("/", async (req: AuthRequest, res) => {
  try {
    const query = parseQuery(placeVerificationQuerySchema, req, res);
    if (!query) return;

    const keys = Array.from(
      new Set(
        query.keys
          .split(",")
          .map((key) => key.trim())
          .filter(Boolean),
      ),
    ).slice(0, 50);

    if (keys.length === 0) {
      res.json([]);
      return;
    }

    const rows = await prisma.placeVerification.findMany({
      where: { placeKey: { in: keys } },
      select: {
        placeKey: true,
        userId: true,
        verdict: true,
        createdAt: true,
      },
    });

    res.setHeader("Cache-Control", "no-store");
    res.json(summarize(rows, req.user!.id));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load place trust signals" });
  }
});

// POST /api/places/verifications – confirm or report a place
router.post("/", placeVerificationLimit, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(placeVerificationSchema, req, res);
    if (!body) return;

    await prisma.placeVerification.upsert({
      where: {
        userId_placeKey: {
          userId: req.user!.id,
          placeKey: body.placeKey,
        },
      },
      create: {
        userId: req.user!.id,
        placeKey: body.placeKey,
        placeName: body.placeName,
        placeAddress: body.placeAddress ?? null,
        placeType: body.placeType,
        latitude: body.latitude,
        longitude: body.longitude,
        verdict: body.verdict,
        note: body.note ?? null,
      },
      update: {
        placeName: body.placeName,
        placeAddress: body.placeAddress ?? null,
        placeType: body.placeType,
        latitude: body.latitude,
        longitude: body.longitude,
        verdict: body.verdict,
        note: body.note ?? null,
      },
    });

    const rows = await prisma.placeVerification.findMany({
      where: { placeKey: body.placeKey },
      select: {
        placeKey: true,
        userId: true,
        verdict: true,
        createdAt: true,
      },
    });

    const summary = summarize(rows, req.user!.id)[0];
    res.json(summary);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to save place trust signal" });
  }
});

export default router;
