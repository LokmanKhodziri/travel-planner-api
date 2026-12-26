import { Router } from "express";
import { APICallError } from "ai";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { aiLimit } from "../middleware/rate-limit.js";
import { getTripForRole, EDIT_ROLES } from "../lib/trip-access.js";
import { detectSupportedImageType } from "../lib/image-signature.js";
import {
  aiApplyExpenseSuggestionSchema,
  aiApplyRevisionSchema,
  aiApplyTripDraftSchema,
  aiBillTextRequestSchema,
  aiDraftBudgetRequestSchema,
  aiExpenseSuggestionRequestSchema,
  aiRevisionRequestSchema,
  aiTripClarifyRequestSchema,
  aiTripDraftRequestSchema,
  parseBody,
} from "../lib/validation.js";
import {
  aiConfigured,
  aiModelName,
  aiVisionConfigured,
  applyExpenseSuggestion,
  applyRevision,
  createTripFromDraft,
  estimateDraftBudget,
  generateExpenseSuggestion,
  generateItineraryRevision,
  generateTripClarification,
  generateTripDraft,
  parseBillText,
  validateDraftForApply,
  BUDGET_TIERS,
  scanBillImage,
  scanHalalLabel,
} from "../services/ai-planner.js";

const router = Router();

router.use(requireAuth);

router.get("/status", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    configured: aiConfigured(),
    model: aiModelName(),
    visionConfigured: aiVisionConfigured(),
  });
});

router.get("/budget-tiers", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json({
    tiers: Object.entries(BUDGET_TIERS).map(([id, tier]) => ({
      id,
      ...tier,
    })),
  });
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
  if (message === "AI_VISION_NOT_CONFIGURED") {
    res.status(503).json({
      error:
        "Bill scanning needs a vision-capable AI key (for example GOOGLE_GENERATIVE_AI_API_KEY).",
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

// POST /api/ai/trip-clarify – ask for missing trip context before planning.
router.post("/trip-clarify", aiLimit, async (req: AuthRequest, res) => {
  if (!aiConfigured()) {
    aiUnavailable(res);
    return;
  }
  const body = parseBody(aiTripClarifyRequestSchema, req, res);
  if (!body) return;

  try {
    const clarify = await generateTripClarification({
      prompt: body.prompt,
      context: body.context,
      startDate: body.startDate,
      endDate: body.endDate,
    });
    res.json({ clarify });
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trip-draft/budget – optional budget estimate for a draft.
router.post("/trip-draft/budget", aiLimit, async (req: AuthRequest, res) => {
  if (!aiConfigured()) {
    aiUnavailable(res);
    return;
  }
  const body = parseBody(aiDraftBudgetRequestSchema, req, res);
  if (!body) return;

  try {
    const result = await estimateDraftBudget({
      draft: body.draft,
      totalBudget: body.totalBudget,
      budgetPeriod: body.budgetPeriod,
      style: body.style,
      travelers: body.travelers,
      notes: body.notes,
    });
    // Keep the pre-plan fields for older deployed web clients.
    res.json({
      plan: result,
      budget: result.budget,
      expenses: result.expenses,
    });
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trip-draft – generate a previewable itinerary.
router.post("/trip-draft", aiLimit, async (req: AuthRequest, res) => {
  if (!aiConfigured()) {
    aiUnavailable(res);
    return;
  }
  const body = parseBody(aiTripDraftRequestSchema, req, res);
  if (!body) return;

  try {
    const result = await generateTripDraft({
      prompt: body.prompt,
      context: body.context,
      destination: body.destination,
      answers: body.answers,
      startDate: body.startDate,
      endDate: body.endDate,
      travelers: body.travelers,
      interests: body.interests,
    });
    res.json(result);
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trip-draft/apply – create the trip from an approved draft.
router.post("/trip-draft/apply", aiLimit, async (req: AuthRequest, res) => {
  const body = parseBody(aiApplyTripDraftSchema, req, res);
  if (!body) return;

  try {
    const validation = await validateDraftForApply(body.draft);
    if (validation.errors.length > 0) {
      res.status(422).json({
        error: "The itinerary has unresolved issues. Review the plan before saving.",
        validation,
      });
      return;
    }

    const trip = await createTripFromDraft(
      body.draft,
      req.user!.id,
      body.prompt,
      body.answers?.map((answer) => `${answer.id}: ${answer.answer}`) ?? [],
    );
    res.status(201).json({ ...trip, validation });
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
      variant: body.variant,
    });
    res.json({ revision });
  } catch (e) {
    handleAiError(res, e);
  }
});

// POST /api/ai/trips/:tripId/expenses – suggest a budget and expenses.
router.post(
  "/trips/:tripId/expenses",
  aiLimit,
  async (req: AuthRequest, res) => {
    if (!aiConfigured()) {
      aiUnavailable(res);
      return;
    }
    const body = parseBody(aiExpenseSuggestionRequestSchema, req, res);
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
      const suggestion = await generateExpenseSuggestion({
        tripId: trip.id,
        totalBudget: body.totalBudget,
        budgetPeriod: body.budgetPeriod,
        travelers: body.travelers,
        style: body.style,
        currency: body.currency,
        notes: body.notes,
      });
      res.json({ suggestion });
    } catch (e) {
      handleAiError(res, e);
    }
  },
);

// POST /api/ai/trips/:tripId/expenses/apply – add approved expenses + budget.
router.post(
  "/trips/:tripId/expenses/apply",
  aiLimit,
  async (req: AuthRequest, res) => {
    const body = parseBody(aiApplyExpenseSuggestionSchema, req, res);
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
      const result = await applyExpenseSuggestion({
        tripId: trip.id,
        budget: body.budget,
        expenses: body.expenses,
      });
      res.json(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (/date|amount|category|invalid/i.test(message)) {
        res.status(400).json({ error: message });
        return;
      }
      console.error("AI expense apply error:", e);
      res.status(500).json({ error: "Failed to apply the expense suggestion." });
    }
  },
);

// POST /api/ai/trips/:tripId/expenses/parse-text – read bill text into an expense.
router.post(
  "/trips/:tripId/expenses/parse-text",
  aiLimit,
  async (req: AuthRequest, res) => {
    if (!aiConfigured()) {
      aiUnavailable(res);
      return;
    }
    const body = parseBody(aiBillTextRequestSchema, req, res);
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
      const expense = await parseBillText({
        text: body.text,
        tripId: trip.id,
      });
      res.json({ expense });
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "AI_NOT_A_RECEIPT") {
        res.status(422).json({
          error:
            "This text does not look like a bill. Check the amount and total line.",
        });
        return;
      }
      handleAiError(res, e);
    }
  },
);

// POST /api/ai/trips/:tripId/expenses/scan – read a bill image into an expense.
router.post(
  "/trips/:tripId/expenses/scan",
  aiLimit,
  async (req: AuthRequest, res) => {
    if (!aiVisionConfigured()) {
      res.status(503).json({
        error:
          "Bill scanning needs a vision-capable AI key (for example GOOGLE_GENERATIVE_AI_API_KEY).",
      });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: "Attach a bill image." });
      return;
    }
    const mediaType = String(req.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!mediaType.startsWith("image/")) {
      res.status(415).json({ error: "Upload a JPEG, PNG or WebP image." });
      return;
    }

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
      const expense = await scanBillImage({
        buffer: req.body,
        mediaType,
        tripId: trip.id,
      });
      res.json({ expense });
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "AI_NOT_A_RECEIPT") {
        res.status(422).json({
          error:
            "This image doesn't look like a bill. Try a clearer photo of the receipt.",
        });
        return;
      }
      handleAiError(res, e);
    }
  },
);

// POST /api/ai/halal/scan – read a food label for halal ingredient screening.
router.post("/halal/scan", aiLimit, async (req: AuthRequest, res) => {
  if (!aiVisionConfigured()) {
    res.status(503).json({
      error:
        "Label scanning needs a vision-capable AI key (for example GOOGLE_GENERATIVE_AI_API_KEY).",
    });
    return;
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: "Attach a photo of the ingredient label." });
    return;
  }
  const declaredType = String(req.headers["content-type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!declaredType.startsWith("image/")) {
    res.status(415).json({ error: "Upload a JPEG, PNG or WebP image." });
    return;
  }
  const mediaType = detectSupportedImageType(req.body);
  if (!mediaType) {
    res.status(415).json({
      error: "Upload a valid JPEG, PNG or WebP image.",
    });
    return;
  }

  try {
    const result = await scanHalalLabel({
      buffer: req.body,
      mediaType,
    });
    res.json({ result });
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (message === "AI_NOT_INGREDIENT_LABEL") {
      res.status(422).json({
        error:
          "We couldn't find an ingredient list in that photo. Try a close, well-lit photo of the ingredients panel.",
      });
      return;
    }
    if (message === "AI_LABEL_UNREADABLE") {
      res.status(422).json({
        error:
          "The ingredient text is too blurry to read. Try again with a sharper, closer photo.",
      });
      return;
    }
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
        instruction: body.instruction,
        summary: body.summary,
        memoryNotes: body.memoryNotes,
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
