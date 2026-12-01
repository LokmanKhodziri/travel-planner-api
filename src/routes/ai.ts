import { Router } from "express";
import { APICallError } from "ai";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { aiLimit } from "../middleware/rate-limit.js";
import { getTripForRole, EDIT_ROLES } from "../lib/trip-access.js";
import {
  aiApplyRevisionSchema,
  aiApplyTripDraftSchema,
  aiRevisionRequestSchema,
  aiTripDraftRequestSchema,
  parseBody,
} from "../lib/validation.js";
import {
  aiConfigured,
  aiModelName,
  applyRevision,
  createTripFromDraft,
  generateItineraryRevision,
  generateTripDraft,
} from "../services/ai-planner.js";

const router = Router();

router.use(requireAuth);

router.get("/status", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ configured: aiConfigured(), model: aiModelName() });
});

function aiUnavailable(res: import("express").Response) {
  res.status(503).json({
    error:
      "AI planning is not configured yet. Add an AI provider key (for example GROQ_API_KEY) to the API environment.",
  });
}

function handleAiError(res: import("express").Response, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "AI_NOT_CONFIGURED") {
    aiUnavailable(res);
    return;
  }
  if (message === "AI_BUSY") {
    res.status(503).json({
      error: "The AI is busy right now. Please try again in a moment.",
    });
    return;
  }
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) {
      res.status(429).json({
        error: "The AI is busy right now. Please try again in a minute.",
      });
      return;
    }
    if (error.statusCode === 503) {
      res.status(503).json({
        error: "The AI provider is temporarily unavailable. Please retry shortly.",
      });
      return;
    }
  }
  if (/aborted|timeout|timed out/i.test(message)) {
    res.status(504).json({
      error: "The AI took too long. Try a shorter or simpler request.",
    });
    return;
  }
  console.error("AI planner error:", error);
  res.status(502).json({
    error: "AI planning failed. Please try again with a shorter request.",
  });
}

// POST /api/ai/trip-draft – generate a previewable itinerary.
router.post("/trip-draft", aiLimit, async (req: AuthRequest, res) => {
  if (!aiConfigured()) {
    aiUnavailable(res);
    return;
  }
  const body = parseBody(aiTripDraftRequestSchema, req, res);
  if (!body) return;

  try {
    const draft = await generateTripDraft({
      prompt: body.prompt,
      startDate: body.startDate,
      endDate: body.endDate,
      travelers: body.travelers,
      interests: body.interests,
    });
    res.json({ draft });
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trip-draft/apply – create the trip from an approved draft.
router.post("/trip-draft/apply", aiLimit, async (req: AuthRequest, res) => {
  const body = parseBody(aiApplyTripDraftSchema, req, res);
  if (!body) return;

  try {
    const trip = await createTripFromDraft(body.draft, req.user!.id);
    res.status(201).json(trip);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (
      /date|day|time|inside|invalid|supported/i.test(message) &&
      !/AI_NOT_CONFIGURED/.test(message)
    ) {
      res.status(400).json({ error: message });
      return;
    }
    console.error("AI draft apply error:", e);
    res.status(500).json({ error: "Failed to create the trip from the draft." });
  }
});

// POST /api/ai/trips/:tripId/revise – propose itinerary changes.
router.post("/trips/:tripId/revise", aiLimit, async (req: AuthRequest, res) => {
  if (!aiConfigured()) {
    aiUnavailable(res);
    return;
  }
  const body = parseBody(aiRevisionRequestSchema, req, res);
  if (!body) return;

  const trip = await getTripForRole(
    String(req.params.tripId),
    req.user!.id,
    EDIT_ROLES,
  );
  if (!trip) {
    res.status(404).json({ error: "Trip not found" });
    return;
  }

  try {
    const revision = await generateItineraryRevision({
      tripId: trip.id,
      instruction: body.instruction,
    });
    res.json({ revision });
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trips/:tripId/revise/apply – apply approved operations.
router.post(
  "/trips/:tripId/revise/apply",
  aiLimit,
  async (req: AuthRequest, res) => {
    const body = parseBody(aiApplyRevisionSchema, req, res);
    if (!body) return;

    const trip = await getTripForRole(
      String(req.params.tripId),
      req.user!.id,
      EDIT_ROLES,
    );
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    try {
      const result = await applyRevision({
        tripId: trip.id,
        operations: body.operations,
      });
      res.json(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (/belong|outside|invalid|no changes/i.test(message)) {
        res.status(400).json({ error: message });
        return;
      }
      console.error("AI revision apply error:", e);
      res.status(500).json({ error: "Failed to apply the itinerary changes." });
    }
  },
);

export default router;
