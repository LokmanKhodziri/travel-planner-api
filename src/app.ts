import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import type { NextFunction, Request, Response } from "express";
import "./config/passport.js";
import { prisma } from "./lib/prisma.js";
import {
  requestContext,
  type RequestWithId,
} from "./middleware/request-context.js";
import { captureException } from "./lib/monitoring.js";
import authRoutes from "./routes/auth.js";
import meRoutes from "./routes/me.js";
import userRoutes from "./routes/users.js";
import notificationRoutes from "./routes/notifications.js";
import feedRoutes from "./routes/feed.js";
import aiRoutes from "./routes/ai.js";
import tripsRoutes from "./routes/trips.js";
import locationsRoutes from "./routes/locations.js";
import muslimFeaturesRoutes from "./routes/muslim-features.js";
import activitiesRoutes from "./routes/activities.js";
import expensesRoutes from "./routes/expenses.js";
import budgetRoutes from "./routes/budget.js";
import placesRoutes from "./routes/places.js";
import placeVerificationRoutes from "./routes/place-verifications.js";
import placePhotoRoutes from "./routes/place-photo.js";
import uploadRoutes from "./routes/uploads.js";
import exchangeRoutes from "./routes/exchange.js";
import tripCoverRoutes from "./routes/trip-cover.js";
import halalProductRoutes from "./routes/halal-products.js";
import sharedRoutes from "./routes/shared.js";
import adminRoutes from "./routes/admin.js";
import memberRoutes from "./routes/members.js";
import enrichmentRoutes from "./routes/enrichment.js";
import jobRoutes from "./routes/jobs.js";
import photoRoutes from "./routes/photos.js";
import importRoutes from "./routes/import.js";
import feedbackRoutes from "./routes/feedback.js";
import dateOptionRoutes from "./routes/date-options.js";

const app = express();
const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:3000";

app.use(requestContext);

const trustProxy = process.env.TRUST_PROXY?.trim();
if (trustProxy) {
  app.set("trust proxy", trustProxy === "true" ? true : Number(trustProxy));
}
const allowedOrigins = new Set(
  [
    FRONTEND_URL,
    ...(process.env.CORS_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ].filter(Boolean),
);

function isAllowedVercelPreview(origin: string) {
  const previewPattern = process.env.VERCEL_PREVIEW_ORIGIN_REGEX;
  if (!previewPattern) return false;

  try {
    return new RegExp(previewPattern).test(origin);
  } catch {
    console.warn("Invalid VERCEL_PREVIEW_ORIGIN_REGEX value");
    return false;
  }
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin) || isAllowedVercelPreview(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`CORS blocked origin: ${origin}`));
    },
    credentials: true,
  }),
);
app.use(cookieParser());
const aiImageRaw = express.raw({ type: "image/*", limit: "8mb" });
app.use((req, res, next) => {
  if (
    /^\/api\/ai\/trips\/[^/]+\/expenses\/scan\/?$/.test(req.path) ||
    /^\/api\/ai\/halal\/scan\/?$/.test(req.path)
  ) {
    aiImageRaw(req, res, next);
    return;
  }
  next();
});
app.use(express.json());
app.use(passport.initialize());

// Auth (OAuth + logout)
app.use("/auth", authRoutes);

// API
app.use("/api/auth/me", meRoutes);
app.use("/api/users", userRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/feed", feedRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/trips/:tripId/date-options", dateOptionRoutes);
app.use("/api/trips", tripsRoutes);
app.use("/api/trips/:tripId/members", memberRoutes);
app.use("/api/trips/:tripId/enrichment", enrichmentRoutes);
app.use("/api/trips/:tripId/photos", photoRoutes);
app.use("/api/trips/:tripId/import", importRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/trips/:tripId", muslimFeaturesRoutes);
app.use("/api/trips/:tripId/activities", activitiesRoutes);
app.use("/api/trips/:tripId/expenses", expensesRoutes);
app.use("/api/trips/:tripId/budget", budgetRoutes);
app.use("/api/locations", locationsRoutes);
app.use("/api/places", placesRoutes);
app.use("/api/places/verifications", placeVerificationRoutes);
app.use("/api/place-photo", placePhotoRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/exchange-rate", exchangeRoutes);
app.use("/api/trip-cover", tripCoverRoutes);
app.use("/api/shared", sharedRoutes);
app.use("/api/halal/products", halalProductRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/feedback", feedbackRoutes);

// Health
const APP_VERSION =
  process.env.APP_VERSION ??
  process.env.RENDER_GIT_COMMIT ??
  process.env.VERCEL_GIT_COMMIT_SHA ??
  "dev";

app.get("/health/live", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    service: "musafir-go-api",
    version: APP_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get(["/health", "/health/ready"], async (req: RequestWithId, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      database: "up",
      service: "musafir-go-api",
      version: APP_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      requestId: req.requestId,
    });
  } catch (e) {
    console.error(
      JSON.stringify({
        level: "error",
        requestId: req.requestId,
        message: "Health check failed",
        error: e instanceof Error ? e.message : String(e),
      }),
    );
    res.status(503).json({
      ok: false,
      database: "down",
      requestId: req.requestId,
    });
  }
});

// Last-resort handler for errors that escape a route's own try/catch.
app.use(
  (
    error: Error,
    req: RequestWithId,
    res: Response,
    next: NextFunction,
  ) => {
    const requestId = req.requestId ?? "unknown";
    captureException(error, {
      requestId,
      method: req.method,
      path: req.originalUrl.split("?")[0],
    });
    console.error(
      JSON.stringify({
        level: "error",
        requestId,
        method: req.method,
        path: req.originalUrl.split("?")[0],
        message: error.message,
        stack: process.env.NODE_ENV === "production" ? undefined : error.stack,
      }),
    );

    if (res.headersSent) {
      next(error);
      return;
    }

    res.status(500).json({ error: "Internal server error", requestId });
  },
);

export default app;
