import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { exchangeRateLimit } from "../middleware/rate-limit.js";
import { getExchangeRate } from "../services/exchange-rates.js";
import { exchangeRateQuerySchema, parseQuery } from "../lib/validation.js";

const router = Router();

router.use(requireAuth);

router.get("/", exchangeRateLimit, async (req: AuthRequest, res) => {
  const query = parseQuery(exchangeRateQuerySchema, req, res);
  if (!query) return;

  try {
    const rate = await getExchangeRate(query.from, query.to, query.date);
    res.json(rate);
  } catch (e) {
    console.error(e);
    res.status(502).json({
      error: (e as Error).message ?? "Failed to load exchange rate",
    });
  }
});

export default router;
