import { Router } from "express";
import { tripCoverLimit } from "../middleware/rate-limit.js";
import { getTripCoverImage } from "../services/geoapify.js";
import { parseQuery, tripCoverQuerySchema } from "../lib/validation.js";

const router = Router();

/**
 * Public map-cover image so seeded/new trips never need to expose the
 * Geoapify key in a browser URL.
 */
router.get("/", tripCoverLimit, async (req, res) => {
  const query = parseQuery(tripCoverQuerySchema, req, res);
  if (!query) return;

  try {
    const { data, contentType } = await getTripCoverImage(
      query.latitude,
      query.longitude,
    );
    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Cache-Control",
      "public, max-age=86400, stale-while-revalidate=604800",
    );
    res.send(Buffer.from(data, "base64"));
  } catch (e) {
    console.error(e);
    res
      .status(502)
      .json({ error: (e as Error).message ?? "Failed to generate trip cover" });
  }
});

export default router;
