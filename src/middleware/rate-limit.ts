import type { Response, NextFunction } from "express";
import type { AuthRequest } from "./auth.js";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let pruneCounter = 0;

function pruneExpired(now: number) {
  pruneCounter += 1;
  if (pruneCounter % 200 !== 0) return;
  for (const [key, bucket] of buckets) {
    if (now >= bucket.resetAt) buckets.delete(key);
  }
}

export function rateLimit(options: {
  name: string;
  windowMs: number;
  max: number;
}) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const now = Date.now();
    pruneExpired(now);

    const identity = req.user?.id ?? req.ip ?? "anonymous";
    const key = `${options.name}:${identity}`;
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader("X-RateLimit-Limit", String(options.max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.max) {
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: "Too many requests. Please wait before trying again.",
        retryAfter,
      });
      return;
    }

    next();
  };
}

export const PLACES_LOOKUP_MAX_PER_MINUTE = 30;
export const PLACES_SEARCH_MAX_PER_MINUTE = 60;
export const EXCHANGE_RATE_MAX_PER_MINUTE = 120;
export const TRIP_COVER_MAX_PER_MINUTE = 60;
export const SHARED_TRIP_MAX_PER_MINUTE = 120;
export const SHARED_SUGGESTION_MAX_PER_10_MINUTES = 5;
export const PLACE_VERIFICATION_MAX_PER_MINUTE = 30;
export const UPLOAD_MAX_PER_MINUTE = 20;
export const AUTH_ATTEMPT_MAX_PER_MINUTE = (() => {
  const configured = Number(process.env.AUTH_ATTEMPT_MAX_PER_MINUTE);
  return Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : 10;
})();
export const AUTH_REFRESH_MAX_PER_MINUTE = 120;

/** Nearby, recommendations, travel times — these can fan out to Google. */
export const placesLookupLimit = rateLimit({
  name: "places-lookup",
  windowMs: 60_000,
  max: PLACES_LOOKUP_MAX_PER_MINUTE,
});

/** Autocomplete while typing. */
export const placesSearchLimit = rateLimit({
  name: "places-search",
  windowMs: 60_000,
  max: PLACES_SEARCH_MAX_PER_MINUTE,
});

/** Password guessing protection for login/signup. */
export const authAttemptLimit = rateLimit({
  name: "auth-attempt",
  windowMs: 60_000,
  max: AUTH_ATTEMPT_MAX_PER_MINUTE,
});

/** Refresh-token rotation happens from the web middleware and API client. */
export const authRefreshLimit = rateLimit({
  name: "auth-refresh",
  windowMs: 60_000,
  max: AUTH_REFRESH_MAX_PER_MINUTE,
});

/** Historical FX lookups for expense conversion. */
export const exchangeRateLimit = rateLimit({
  name: "exchange-rate",
  windowMs: 60_000,
  max: EXCHANGE_RATE_MAX_PER_MINUTE,
});

/** Public trip-cover images; only map images for rounded coordinates. */
export const tripCoverLimit = rateLimit({
  name: "trip-cover",
  windowMs: 60_000,
  max: TRIP_COVER_MAX_PER_MINUTE,
});

/** Public share links; tokens are unguessable but still rate-limited by IP. */
export const sharedTripLimit = rateLimit({
  name: "shared-trip",
  windowMs: 60_000,
  max: SHARED_TRIP_MAX_PER_MINUTE,
});

/** Guest suggestions are unauthenticated, so keep the write rate low. */
export const sharedSuggestionLimit = rateLimit({
  name: "shared-suggestion",
  windowMs: 10 * 60_000,
  max: SHARED_SUGGESTION_MAX_PER_10_MINUTES,
});

/** Community place trust votes; one verdict per user per place. */
export const placeVerificationLimit = rateLimit({
  name: "place-verification",
  windowMs: 60_000,
  max: PLACE_VERIFICATION_MAX_PER_MINUTE,
});

/** Image uploads to Neon Object Storage. */
export const uploadLimit = rateLimit({
  name: "upload",
  windowMs: 60_000,
  max: UPLOAD_MAX_PER_MINUTE,
});

/** Duplicating a trip clones its itinerary; keep it deliberate. */
export const DUPLICATE_TRIP_MAX_PER_MINUTE = 10;
export const duplicateTripLimit = rateLimit({
  name: "duplicate-trip",
  windowMs: 60_000,
  max: DUPLICATE_TRIP_MAX_PER_MINUTE,
});

/** Calendar imports create many activities at once. */
export const CALENDAR_IMPORT_MAX_PER_MINUTE = 10;
export const calendarImportLimit = rateLimit({
  name: "calendar-import",
  windowMs: 60_000,
  max: CALENDAR_IMPORT_MAX_PER_MINUTE,
});

/** Booking confirmations are parsed and previewed; keep it deliberate. */
export const BOOKING_IMPORT_MAX_PER_MINUTE = 10;
export const bookingImportLimit = rateLimit({
  name: "booking-import",
  windowMs: 60_000,
  max: BOOKING_IMPORT_MAX_PER_MINUTE,
});

/** Creating the sample trip is a small onboarding action. */
export const DEMO_TRIP_MAX_PER_MINUTE = 5;
export const demoTripLimit = rateLimit({
  name: "demo-trip",
  windowMs: 60_000,
  max: DEMO_TRIP_MAX_PER_MINUTE,
});

/** Beta feedback should be deliberate, not a firehose. */
export const FEEDBACK_MAX_PER_10_MINUTES = 5;
export const feedbackLimit = rateLimit({
  name: "feedback",
  windowMs: 10 * 60_000,
  max: FEEDBACK_MAX_PER_10_MINUTES,
});

/** Username search is typed ahead; keep it cheap and hard to scrape. */
export const USER_SEARCH_MAX_PER_MINUTE = 60;
export const userSearchLimit = rateLimit({
  name: "user-search",
  windowMs: 60_000,
  max: USER_SEARCH_MAX_PER_MINUTE,
});

/** Follow toggles are cheap but should still be bounded. */
export const FOLLOW_MAX_PER_MINUTE = 60;
export const followLimit = rateLimit({
  name: "follow",
  windowMs: 60_000,
  max: FOLLOW_MAX_PER_MINUTE,
});

/** Blocking is a privacy action; keep it bounded like follows. */
export const BLOCK_MAX_PER_MINUTE = 60;
export const blockLimit = rateLimit({
  name: "block",
  windowMs: 60_000,
  max: BLOCK_MAX_PER_MINUTE,
});

/** AI planning calls can be expensive; keep them deliberate. */
export const AI_MAX_PER_MINUTE = 10;
export const aiLimit = rateLimit({
  name: "ai",
  windowMs: 60_000,
  max: AI_MAX_PER_MINUTE,
});

/** Halal product search hits a public open database; keep lookups deliberate. */
export const HALAL_SEARCH_MAX_PER_MINUTE = 20;
export const halalSearchLimit = rateLimit({
  name: "halal-search",
  windowMs: 60_000,
  max: HALAL_SEARCH_MAX_PER_MINUTE,
});

/** Comments are conversational but should still be bounded. */
export const COMMENT_MAX_PER_MINUTE = 30;
export const commentLimit = rateLimit({
  name: "comment",
  windowMs: 60_000,
  max: COMMENT_MAX_PER_MINUTE,
});

/** Reports are deliberate; one user cannot flood the moderation inbox. */
export const REPORT_MAX_PER_10_MINUTES = 5;
export const reportLimit = rateLimit({
  name: "report",
  windowMs: 10 * 60_000,
  max: REPORT_MAX_PER_10_MINUTES,
});
