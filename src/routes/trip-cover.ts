import { Router } from "express";
import { tripCoverLimit } from "../middleware/rate-limit.js";
import { getTripCoverImage } from "../services/geoapify.js";
import { parseQuery, tripCoverQuerySchema } from "../lib/validation.js";

const router = Router();

const FALLBACK_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420" viewBox="0 0 900 420" role="img" aria-label="Map cover temporarily unavailable">
  <defs>
    <linearGradient id="cover" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0f5b47"/>
      <stop offset="1" stop-color="#0a3d30"/>
    </linearGradient>
    <pattern id="grid" width="60" height="60" patternUnits="userSpaceOnUse">
      <path d="M60 0H0V60" fill="none" stroke="#ffffff" stroke-opacity="0.08"/>
    </pattern>
  </defs>
  <rect width="900" height="420" fill="url(#cover)"/>
  <rect width="900" height="420" fill="url(#grid)"/>
  <path d="M450 148c-26 0-47 21-47 47 0 35 47 79 47 79s47-44 47-79c0-26-21-47-47-47Z" fill="none" stroke="#f2cd85" stroke-width="6"/>
  <circle cx="450" cy="195" r="15" fill="#f2cd85"/>
  <text x="450" y="324" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34" fill="#f7f1e6">Musafir·Go</text>
  <text x="450" y="358" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="16" fill="#e8efe9" opacity="0.85">Map cover temporarily unavailable</text>
</svg>`;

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
    // Keep the itinerary card intact when the map provider is misconfigured or
    // temporarily unavailable. Short caching lets the real cover return later.
    console.warn("Trip cover fallback:", (e as Error).message);
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
    res.setHeader("X-Trip-Cover-Fallback", "1");
    res.status(200).send(FALLBACK_COVER_SVG);
  }
});

export default router;
