import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { placesSearchLimit } from "../middleware/rate-limit.js";
import { searchPlaces } from "../services/places.js";
import { parseQuery, placesSearchQuerySchema } from "../lib/validation.js";

const router = Router();
router.use(requireAuth);

router.get("/search", placesSearchLimit, async (req: AuthRequest, res) => {
  const query = parseQuery(placesSearchQuerySchema, req, res);
  if (!query) return;

  try {
    const suggestions = await searchPlaces(query.input);
    res.json(suggestions);
  } catch (e) {
    console.error(e);
    res
      .status(500)
      .json({
        error: (e as Error).message ?? "Failed to load place suggestions",
      });
  }
});

export default router;
