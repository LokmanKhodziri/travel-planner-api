import { Router } from "express";
import multer from "multer";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { EDIT_ROLES, tripMemberFilter } from "../lib/trip-access.js";
import {
  bookingImportLimit,
  calendarImportLimit,
} from "../middleware/rate-limit.js";
import { parseCalendarEvents } from "../services/calendar-import.js";
import { parseBookingText } from "../services/booking-import.js";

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

// POST /api/trips/:tripId/import/booking
// Parses pasted confirmation text. `preview: true` returns the stops without
// writing anything; the client reviews them and sends the chosen indices.
router.post("/booking", bookingImportLimit, async (req: AuthRequest, res) => {
  try {
    const body = (req.body ?? {}) as {
      text?: unknown;
      preview?: unknown;
      selected?: unknown;
      timezoneOffsetMinutes?: unknown;
    };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length < 10) {
      res.status(400).json({ error: "Paste a booking confirmation to import." });
      return;
    }
    if (text.length > 20_000) {
      res
        .status(400)
        .json({ error: "Booking text must be 20,000 characters or fewer." });
      return;
    }

    const trip = await prisma.trip.findFirst({
      where: {
        id: req.params.tripId as string,
        ...(req.user!.role === "ADMIN"
          ? {}
          : tripMemberFilter(req.user!.id, [...EDIT_ROLES])),
      },
      select: { id: true, startDate: true, endDate: true },
    });
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const parsed = parseBookingText(text, {
      defaultYear: trip.startDate.getUTCFullYear(),
      timezoneOffsetMinutes: Number(body.timezoneOffsetMinutes),
      tripStart: trip.startDate,
      tripEnd: trip.endDate,
    });

    if (parsed.items.length === 0) {
      const formatDate = (value: Date) =>
        new Intl.DateTimeFormat("en-GB", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "UTC",
        }).format(value);
      res.status(400).json({
        error:
          parsed.skippedOutside > 0
            ? `Those dates fall outside this trip (${formatDate(
                trip.startDate,
              )} – ${formatDate(trip.endDate)}).`
            : "No dated stops found. Include the date and time, for example: 10 Dec 2026, 09:00 - 12:30.",
      });
      return;
    }

    if (body.preview === true) {
      res.json({
        items: parsed.items.map((item) => ({
          title: item.title,
          kind: item.kind,
          start: item.start.toISOString(),
          end: item.end.toISOString(),
          address: item.address ?? null,
          notes: item.notes ?? null,
          source: item.source,
        })),
        skippedOutside: parsed.skippedOutside,
      });
      return;
    }

    let chosen = parsed.items;
    if (Array.isArray(body.selected)) {
      const selected = new Set(
        body.selected.filter(
          (value): value is number => Number.isInteger(value) && value >= 0,
        ),
      );
      chosen = parsed.items.filter((_, index) => selected.has(index));
    }
    if (chosen.length === 0) {
      res.status(400).json({ error: "Select at least one stop to import." });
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

    let skipped = parsed.skippedOutside;
    const data = [];
    for (const item of chosen) {
      const key = `${item.title.toLowerCase()}|${item.start.toISOString()}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      data.push({
        tripId: trip.id,
        title: item.title,
        description: item.notes ?? null,
        address: item.address ?? null,
        startTime: item.start,
        endTime: item.end,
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
    res.status(500).json({ error: "Failed to import the booking" });
  }
});

export default router;
