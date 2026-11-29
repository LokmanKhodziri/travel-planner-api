import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { placesLookupLimit } from "../middleware/rate-limit.js";
import { parseQuery, placePhotoQuerySchema } from "../lib/validation.js";
import { findDestinationPhoto } from "../services/geoapify.js";

const router = Router();

router.use(requireAuth);

// GET /api/place-photo?query=Tokyo%20Tower
router.get("/", placesLookupLimit, async (req: AuthRequest, res) => {
  try {
    const query = parseQuery(placePhotoQuerySchema, req, res);
    if (!query) return;

    const photo = await findDestinationPhoto(query.query);
    res.setHeader("Cache-Control", "no-store");
    res.json(photo);
  } catch (e) {
    console.error(e);
    res.status(502).json({
      error:
        (e as Error).message ??
        "Could not look up a photo for that place. Try the map cover or upload an image.",
    });
  }
});

export default router;
