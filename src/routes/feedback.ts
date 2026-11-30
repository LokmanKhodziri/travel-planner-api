import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { feedbackSchema, parseBody } from "../lib/validation.js";
import { feedbackLimit } from "../middleware/rate-limit.js";

const router = Router();

router.use(requireAuth);

// POST /api/feedback – an in-app note for the beta maintainer
router.post("/", feedbackLimit, async (req: AuthRequest, res) => {
  try {
    const body = parseBody(feedbackSchema, req, res);
    if (!body) return;

    const feedback = await prisma.feedback.create({
      data: {
        userId: req.user!.id,
        message: body.message,
        page: body.page?.trim() || null,
      },
      select: { id: true, createAt: true },
    });

    res.status(201).json({
      id: feedback.id,
      createdAt: feedback.createAt,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not send your feedback" });
  }
});

export default router;
