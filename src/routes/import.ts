import { Router } from "express";
import multer from "multer";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { EDIT_ROLES, tripMemberFilter } from "../lib/trip-access.js";
import { calendarImportLimit } from "../middleware/rate-limit.js";
import { parseCalendarEvents } from "../services/calendar-import.js";

const router = Router({ mergeParams: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 512 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (
      file.mimetype === "text/calendar" ||
      file.originalname.toLowerCase().endsWith(".ics")
    ) {
      callback(null, true);
      return;
    }
    callback(new Error("Upload an .ics calendar file."));
  },
});

router.use(requireAuth);

// POST /api/trips/:tripId/import/calendar
router.post(
  "/calendar",
  calendarImportLimit,
  (req, res, next) => {
    upload.single("file")(req, res, (error) => {
      if (error) {
        res.status(400).json({
          error:
            error instanceof multer.MulterError &&
            error.code === "LIMIT_FILE_SIZE"
              ? "Calendar must be 512KB or smaller."
              : error.message,
        });
        return;
      }
      next();
    });
  },
  async (req: AuthRequest & { file?: Express.Multer.File }, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Choose an .ics file." });
        return;
      }

      const trip = await prisma.trip.findFirst({
        where: {
          id: req.params.tripId as string,
          ...(req.user!.role === "ADMIN"
            ? {}
            : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
        },
        select: { id: true },
      });
      if (!trip) {
        res.status(404).json({ error: "Trip not found" });
        return;
      }

      let parsed;
      try {
        parsed = parseCalendarEvents(req.file.buffer.toString("utf8"));
      } catch (e) {
        res
          .status(400)
          .json({ error: (e as Error).message ?? "Could not read the calendar" });
        return;
      }

      if (parsed.events.length === 0) {
        res.status(400).json({ error: "No events found in that calendar." });
        return;
      }

      const [existing, count] = await Promise.all([
        prisma.itineraryActivity.findMany({
          where: { tripId: trip.id },
          select: { title: true, startTime: true },
        }),
        prisma.itineraryActivity.count({ where: { tripId: trip.id } }),
      ]);

      const existingKeys = new Set(
        existing.map(
          (activity) =>
            `${activity.title.toLowerCase()}|${activity.startTime.toISOString()}`,
        ),
      );

      let skipped = parsed.skipped;
      const data = [];
      for (const event of parsed.events) {
        const key = `${event.title.toLowerCase()}|${event.start.toISOString()}`;
        if (existingKeys.has(key)) {
          skipped += 1;
          continue;
        }

        const description = [
          event.description,
          event.allDay ? "All-day event" : null,
          "Imported from calendar",
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 2000);

        data.push({
          tripId: trip.id,
          title: event.title,
          description: description || null,
          address: event.location ?? null,
          startTime: event.start,
          endTime: event.end,
          order: count + data.length,
        });
      }

      if (data.length > 0) {
        await prisma.itineraryActivity.createMany({ data });
      }

      res.status(data.length > 0 ? 201 : 200).json({
        imported: data.length,
        skipped,
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to import the calendar" });
    }
  },
);

export default router;
