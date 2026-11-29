import { Router, type Response } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import {
  EDIT_ROLES,
  READ_ROLES,
  getTripRole,
  tripMemberFilter,
} from "../lib/trip-access.js";
import { paginate, toPagination } from "../lib/pagination.js";
import {
  addTripPhotoSchema,
  paginationQuerySchema,
  parseBody,
  parseQuery,
  updateTripPhotoSchema,
} from "../lib/validation.js";
import { deleteStoredObjects } from "../services/object-storage.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

const photoSelect = {
  id: true,
  url: true,
  caption: true,
  createAt: true,
  user: {
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
    },
  },
} as const;

async function loadTrip(
  req: AuthRequest,
  res: Response,
  roles: readonly ("OWNER" | "EDITOR" | "VIEWER")[],
) {
  const trip = await prisma.trip.findFirst({
    where: {
      id: req.params.tripId as string,
      ...(req.user!.role === "ADMIN"
        ? {}
        : tripMemberFilter(req.user!.id, [...roles])),
    },
    select: { id: true },
  });
  if (!trip) {
    res.status(404).json({ error: "Trip not found" });
    return null;
  }
  return trip;
}

async function canManagePhoto(
  req: AuthRequest,
  tripId: string,
  uploaderId: string,
) {
  if (req.user!.role === "ADMIN" || uploaderId === req.user!.id) return true;
  return (await getTripRole(tripId, req.user!.id)) === "OWNER";
}

// GET /api/trips/:tripId/photos
router.get("/", async (req: AuthRequest, res) => {
  try {
    const query = parseQuery(paginationQuerySchema, req, res);
    if (!query) return;

    const trip = await loadTrip(req, res, READ_ROLES);
    if (!trip) return;

    const { page, limit } = query;
    const [total, photos] = await Promise.all([
      prisma.tripPhoto.count({ where: { tripId: trip.id } }),
      prisma.tripPhoto.findMany({
        where: { tripId: trip.id },
        orderBy: { createAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        select: photoSelect,
      }),
    ]);

    res.setHeader("Cache-Control", "no-store");
    res.json(paginate(photos, total, toPagination(page, limit)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to load photos" });
  }
});

// POST /api/trips/:tripId/photos – save an uploaded photo
router.post("/", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(addTripPhotoSchema, req, res);
    if (!body) return;

    const trip = await loadTrip(req, res, EDIT_ROLES);
    if (!trip) return;

    let key: string | null = null;
    if (body.key) {
      const prefix = `images/${req.user!.id}/`;
      if (!body.key.startsWith(prefix)) {
        res.status(400).json({ error: "Invalid storage key" });
        return;
      }
      key = body.key;
    }

    const photo = await prisma.tripPhoto.create({
      data: {
        tripId: trip.id,
        userId: req.user!.id,
        url: body.url,
        key,
        caption: body.caption ?? null,
      },
      select: photoSelect,
    });

    res.status(201).json(photo);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to save the photo" });
  }
});

// PATCH /api/trips/:tripId/photos/:photoId – edit the caption
router.patch("/:photoId", async (req: AuthRequest, res) => {
  try {
    const body = parseBody(updateTripPhotoSchema, req, res);
    if (!body) return;

    const photo = await prisma.tripPhoto.findFirst({
      where: {
        id: req.params.photoId as string,
        tripId: req.params.tripId as string,
      },
      select: { id: true, userId: true },
    });
    if (!photo) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    if (!(await canManagePhoto(req, req.params.tripId as string, photo.userId))) {
      res.status(403).json({ error: "You cannot edit this photo" });
      return;
    }

    const updated = await prisma.tripPhoto.update({
      where: { id: photo.id },
      data: { caption: body.caption ?? null },
      select: photoSelect,
    });
    res.json(updated);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update the photo" });
  }
});

// DELETE /api/trips/:tripId/photos/:photoId
router.delete("/:photoId", async (req: AuthRequest, res) => {
  try {
    const photo = await prisma.tripPhoto.findFirst({
      where: {
        id: req.params.photoId as string,
        tripId: req.params.tripId as string,
      },
      select: { id: true, userId: true, key: true },
    });
    if (!photo) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    if (!(await canManagePhoto(req, req.params.tripId as string, photo.userId))) {
      res.status(403).json({ error: "You cannot delete this photo" });
      return;
    }

    await prisma.tripPhoto.delete({ where: { id: photo.id } });
    void deleteStoredObjects([photo.key]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete the photo" });
  }
});

export default router;
