import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { halalSearchLimit } from "../middleware/rate-limit.js";
import { parseQuery, halalProductSearchQuerySchema } from "../lib/validation.js";
import { searchHalalProducts } from "../services/openfoodfacts.js";

const router = Router();

router.use(requireAuth);

// GET /api/halal/products/search?q=brand-or-product-or-barcode
router.get("/search", halalSearchLimit, async (req: AuthRequest, res) => {
  const query = parseQuery(halalProductSearchQuerySchema, req, res);
  if (!query) return;

  try {
    const result = await searchHalalProducts(query.q);
    res.setHeader("Cache-Control", "private, max-age=60");
    res.json(result);
  } catch (error) {
    console.error("Open Food Facts search failed:", error);
    res.status(502).json({
      error:
        "Product search is temporarily unavailable. Please try again shortly, or scan the label.",
    });
  }
});

export default router;
