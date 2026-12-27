import type { Request, Response } from "express";
export {
  aiApplyExpenseSuggestionSchema,
  aiApplyRevisionSchema,
  aiApplyTripDraftSchema,
  aiBillTextRequestSchema,
  aiDraftBudgetRequestSchema,
  aiExpenseSuggestionRequestSchema,
  aiRevisionRequestSchema,
  aiTripClarifyRequestSchema,
  aiTripDraftRequestSchema,
} from "./ai-schemas.js";
import { z } from "zod";
import { ExpenseCategory } from "@prisma/client";
import {
  RESERVED_USERNAMES,
  USERNAME_MAX,
  USERNAME_MIN,
} from "./username.js";

function requiredText(max: number, label: string) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} is too long`);
}

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

const dateValue = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() ? new Date(value) : value,
  z.date().refine((date) => !Number.isNaN(date.getTime()), "Invalid date"),
);

const optionalDate = dateValue.optional();

const optionalCurrencyCode = z.preprocess(
  (value) => (value === "" ? null : value),
  z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "Use a 3-letter currency code")
    .transform((value) => value.toUpperCase())
    .optional()
    .nullable(),
);

function coordinate(min: number, max: number, label: string) {
  return z.preprocess(
    (value) => {
      if (value === undefined) return undefined;
      if (value === null || value === "") return null;
      if (typeof value === "string") return Number(value);
      return value;
    },
    z
      .union([z.number(), z.null()])
      .optional()
      .refine(
        (value) =>
          value == null ||
          (Number.isFinite(value) && value >= min && value <= max),
        `${label} is out of range`,
      ),
  );
}

const optionalLatitude = coordinate(-90, 90, "Latitude");
const optionalLongitude = coordinate(-180, 180, "Longitude");

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter code")
  .transform((value) => value.toUpperCase());

const expenseCategory = z.nativeEnum(ExpenseCategory);
const travelMode = z.enum(["walking", "driving", "transit"]);

export const signupSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(200, "Password is too long"),
  name: z.string().trim().max(80).optional().nullable(),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  password: z.string().min(1, "Password is required").max(200),
});

export const verifyEmailSchema = z.object({
  token: requiredText(200, "Verification token"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email required"),
});

export const resetPasswordSchema = z.object({
  token: requiredText(200, "Reset token"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(200, "Password is too long"),
});

export const deleteAccountSchema = z.object({
  password: z.string().max(200).optional(),
  confirm: z
    .string()
    .trim()
    .refine((value) => value === "DELETE", "Type DELETE to confirm"),
});

export const updateProfileSchema = z
  .object({
    name: requiredText(80, "Name").optional(),
    username: z.preprocess(
      (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
      z
        .string()
        .min(
          USERNAME_MIN,
          `Username must be at least ${USERNAME_MIN} characters`,
        )
        .max(
          USERNAME_MAX,
          `Username must be ${USERNAME_MAX} characters or fewer`,
        )
        .regex(
          /^[a-z0-9_]+$/,
          "Use lowercase letters, numbers and underscores only",
        )
        .refine(
          (value) => !RESERVED_USERNAMES.has(value),
          "That username is reserved",
        )
        .optional(),
    ),
    homeCity: z.preprocess(
      (value) => (value === "" ? null : value),
      z.string().trim().max(120).optional().nullable(),
    ),
    timezone: z.preprocess(
      (value) => (value === "" ? null : value),
      z.string().trim().max(100).optional().nullable(),
    ),
    preferredCurrency: z.preprocess(
      (value) => (value === "" ? null : value),
      z
        .string()
        .trim()
        .regex(/^[A-Za-z]{3}$/, "Use a 3-letter currency code")
        .transform((value) => value.toUpperCase())
        .optional()
        .nullable(),
    ),
    autoConvertCurrency: z.boolean().optional(),
    notifyFollows: z.boolean().optional(),
    notifyTripShares: z.boolean().optional(),
    notifyTripInvites: z.boolean().optional(),
    notifyTripComments: z.boolean().optional(),
    discoverable: z.boolean().optional(),
    prayerMethod: z.coerce.number().int().min(0).max(23).optional(),
    asrSchool: z.coerce.number().int().min(0).max(1).optional(),
    highLatitudeRule: z.preprocess(
      (value) => (value === "" || value == null ? null : Number(value)),
      z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]).optional(),
    ),
    image: z.preprocess(
      (value) => (value === "" ? null : value),
      z.string().trim().max(2048).optional().nullable(),
    ),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "No profile fields to update",
  });

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(8, "Current password must be at least 8 characters")
    .max(200),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(200),
  refreshToken: z.string().max(500).optional(),
});

export const createTripSchema = z
  .object({
    title: requiredText(200, "Title"),
    description: requiredText(5000, "Description"),
    imageUrl: z.string().trim().max(2048).optional().nullable(),
    imageCredit: z.string().trim().max(200).optional().nullable(),
    imageCreditUrl: z.string().trim().max(2048).optional().nullable(),
    localCurrency: optionalCurrencyCode,
    startDate: dateValue.optional(),
    endDate: dateValue.optional(),
    isDraft: z.boolean().optional(),
    draftDays: z
      .number()
      .int("Trip length must be a whole number of days")
      .min(1, "Plan at least one day")
      .max(60, "Draft trips can be up to 60 days")
      .optional(),
  })
  .superRefine((trip, ctx) => {
    if (trip.isDraft === true) {
      if (trip.draftDays == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["draftDays"],
          message: "Choose how many days to plan",
        });
      }
      return;
    }

    if (!trip.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "Start date is required",
      });
    }
    if (!trip.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "End date is required",
      });
    }
    if (
      trip.startDate &&
      trip.endDate &&
      trip.endDate < trip.startDate
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "End date cannot be before the start date",
      });
    }
  });

export const setTripDatesSchema = z
  .object({
    startDate: dateValue,
    endDate: dateValue,
  })
  .refine((trip) => trip.endDate >= trip.startDate, {
    message: "End date cannot be before the start date",
    path: ["endDate"],
  });

export const updateTripSchema = z
  .object({
    title: requiredText(200, "Title").optional(),
    description: requiredText(5000, "Description").optional(),
    imageUrl: z.string().trim().max(2048).nullable().optional(),
    imageCredit: z.string().trim().max(200).nullable().optional(),
    imageCreditUrl: z.string().trim().max(2048).nullable().optional(),
    localCurrency: optionalCurrencyCode,
    startDate: dateValue.optional(),
    endDate: dateValue.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "No trip fields to update",
  });

export const duplicateTripSchema = z.object({
  title: requiredText(200, "Title").optional(),
  startDate: optionalDate,
  endDate: optionalDate,
});

export const updateTripVisibilitySchema = z.object({
  visibility: z.enum(["PRIVATE", "FOLLOWERS"]),
});

export const addLocationSchema = z
  .object({
    address: optionalText(500),
    locationTitle: optionalText(200),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
  })
  .refine(
    (data) =>
      Boolean(data.address?.trim()) ||
      (data.latitude != null && data.longitude != null),
    {
      message: "address or latitude/longitude required",
      path: ["address"],
    },
  );

export const reorderLocationsSchema = z.object({
  tripId: requiredText(200, "tripId"),
  locationIds: z
    .array(z.string().trim().min(1))
    .max(500, "Too many location ids"),
});

export const travelersSchema = z.object({
  travelers: z
    .array(requiredText(60, "Traveler"))
    .max(20, "Too many travelers")
    .transform((names) => Array.from(new Set(names))),
});

export const createActivitySchema = z
  .object({
    title: requiredText(200, "Title"),
    description: optionalText(2000),
    address: optionalText(500),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
    startTime: dateValue,
    endTime: dateValue,
    clientId: z.string().trim().max(100).optional(),
  })
  .refine((activity) => activity.endTime > activity.startTime, {
    message: "End time must be after start time",
    path: ["endTime"],
  });

export const updateActivitySchema = z.object({
  title: requiredText(200, "Title").optional(),
  description: optionalText(2000),
  address: optionalText(500),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  startTime: optionalDate,
  endTime: optionalDate,
  version: z.coerce.number().int().min(0).optional(),
});

export const createGuestSuggestionSchema = z.object({
  authorName: requiredText(60, "Name"),
  body: requiredText(1000, "Suggestion"),
  activityId: z.string().trim().max(200).optional().nullable(),
  dayKey: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dayKey must be YYYY-MM-DD")
    .optional()
    .nullable(),
});

export const updateGuestSuggestionSchema = z.object({
  status: z.enum(["OPEN", "RESOLVED"]),
});

export const addTripPhotoSchema = z.object({
  url: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => /^https?:\/\//i.test(value), {
      message: "Photo URL must start with http or https",
    }),
  key: z.string().trim().max(500).optional(),
  caption: optionalText(300),
});

export const updateTripPhotoSchema = z.object({
  caption: optionalText(300),
});

export const createExpenseSchema = z.object({
  title: requiredText(200, "Title"),
  amount: z.coerce.number().positive("Amount must be greater than 0").max(1_000_000_000),
  currency: currency.optional(),
  category: expenseCategory.optional(),
  expenseDate: dateValue,
  notes: optionalText(2000),
  activityId: z.string().trim().min(1).optional().nullable(),
  paidBy: optionalText(60),
  splitBetween: z.array(requiredText(60, "Traveler")).max(20).optional(),
  clientId: z.string().trim().max(100).optional(),
});

export const updateExpenseSchema = z.object({
  title: requiredText(200, "Title").optional(),
  amount: z.coerce
    .number()
    .positive("Amount must be greater than 0")
    .max(1_000_000_000)
    .optional(),
  currency: currency.optional(),
  category: expenseCategory.optional(),
  expenseDate: optionalDate,
  notes: optionalText(2000),
  activityId: z.union([z.string().trim().min(1), z.literal(""), z.null()]).optional(),
  paidBy: optionalText(60),
  splitBetween: z.array(requiredText(60, "Traveler")).max(20).optional(),
});

export const saveBudgetSchema = z
  .object({
    currency: currency.optional(),
    totalAmount: z.coerce
      .number()
      .positive("Total budget must be greater than 0")
      .max(1_000_000_000)
      .nullable()
      .optional(),
    categoryBudgets: z
      .record(
        z.string(),
        z.coerce
          .number()
          .positive("Category budget must be greater than 0")
          .max(1_000_000_000),
      )
      .nullable()
      .optional(),
  })
  .refine(
    (budget) =>
      budget.totalAmount != null ||
      (budget.categoryBudgets != null &&
        Object.keys(budget.categoryBudgets).length > 0),
    {
      message: "Set a total budget and/or at least one category budget",
      path: ["totalAmount"],
    },
  );

export const placesSearchQuerySchema = z.object({
  input: z.string().trim().min(2, "Enter at least 2 characters").max(200),
});

export const prayerTimesQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
});

const radiusQuery = z.coerce
  .number()
  .int()
  .min(100, "radius is too small")
  .max(50_000, "radius is too large")
  .optional();

export const nearbyQuerySchema = z.object({
  radius: radiusQuery,
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
});

export const routeQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  buffer: z.coerce
    .number()
    .int()
    .min(100, "buffer is too small")
    .max(2000, "buffer is too large")
    .optional(),
});

export const tripCoverQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

export const halalProductSearchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(2, "Enter at least 2 characters.")
    .max(100, "Search is too long."),
});

export const placeVerificationSchema = z.object({
  placeKey: requiredText(200, "Place key"),
  placeName: requiredText(200, "Place name"),
  placeAddress: optionalText(500),
  placeType: z.enum(["HALAL", "MOSQUE"]),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  verdict: z.enum(["CONFIRMED", "REPORTED"]),
  note: optionalText(500),
});

export const placeVerificationQuerySchema = z.object({
  keys: z.string().trim().min(1, "keys is required").max(4000),
});

export const placePhotoQuerySchema = z.object({
  query: z.string().trim().min(2, "Enter a place name").max(200),
});

export const recommendationsQuerySchema = z.object({
  radius: radiusQuery,
  exclude: z.string().trim().max(2000).optional(),
  extended: z.enum(["1", "true", "0", "false"]).optional(),
});

export const enqueueRecommendationsSchema = z.object({
  radius: radiusQuery,
  exclude: z.array(z.string().trim().max(200)).max(200).optional(),
  extended: z.boolean().optional(),
});

export const travelTimesQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
  mode: travelMode.optional(),
  order: z.string().trim().max(2000).optional(),
});

export const optimizeDaySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  mode: travelMode.optional(),
  startActivityId: z.string().trim().max(200).optional(),
  endActivityId: z.string().trim().max(200).optional(),
});

export const applyOptimizedDaySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  activities: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(200),
        startTime: dateValue,
        endTime: dateValue,
        order: z.coerce.number().int().min(0),
      }),
    )
    .min(1)
    .max(50),
});

export const exchangeRateQuerySchema = z.object({
  from: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "from must be a 3-letter currency code")
    .transform((value) => value.toUpperCase()),
  to: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "to must be a 3-letter currency code")
    .transform((value) => value.toUpperCase()),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
});

function validationMessage(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export function parseBody<S extends z.ZodTypeAny>(
  schema: S,
  req: Request,
  res: Response,
): z.infer<S> | null {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: "Invalid request",
      details: validationMessage(result.error),
    });
    return null;
  }
  return result.data;
}

export function parseQuery<S extends z.ZodTypeAny>(
  schema: S,
  req: Request,
  res: Response,
): z.infer<S> | null {
  const result = schema.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({
      error: "Invalid request",
      details: validationMessage(result.error),
    });
    return null;
  }
  return result.data;
}

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().max(10_000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});

export const tripMemberRoleSchema = z.enum(["EDITOR", "VIEWER"]);

export const addTripMemberSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Valid email required")
      .transform((value) => value.toLowerCase())
      .optional(),
    username: z
      .string()
      .trim()
      .min(USERNAME_MIN, "Username is too short")
      .max(USERNAME_MAX, "Username is too long")
      .transform((value) => value.toLowerCase())
      .optional(),
    role: tripMemberRoleSchema,
  })
  .refine((data) => Boolean(data.email || data.username), {
    message: "Enter an email or username",
    path: ["email"],
  });

export const updateTripMemberSchema = z.object({
  role: tripMemberRoleSchema,
});

export const feedbackSchema = z.object({
  message: z
    .string()
    .trim()
    .min(10, "Tell us a little more (at least 10 characters)")
    .max(4000, "Feedback is too long"),
  page: z.string().trim().max(500).optional(),
});

export const createTripCommentSchema = z.object({
  body: requiredText(1000, "Comment"),
  parentId: z.preprocess(
    (value) => (value === "" ? null : value),
    z.string().trim().min(1).max(100).optional().nullable(),
  ),
});

export const markNotificationsReadSchema = z.object({
  ids: z.array(z.string().trim().min(1)).max(100).optional(),
});

export const reportUserSchema = z.object({
  reason: z.enum(["SPAM", "HARASSMENT", "IMPERSONATION", "OTHER"]),
  details: z.preprocess(
    (value) => (value === "" ? null : value),
    z.string().trim().max(1000).optional().nullable(),
  ),
});

export const updateReportSchema = z.object({
  status: z.enum(["OPEN", "RESOLVED"]),
});

export const dateOptionSchema = z
  .object({
    label: requiredText(120, "Label"),
    startDate: dateValue,
    endDate: dateValue,
    targetFare: z.preprocess(
      (value) =>
        value === "" || value === undefined || value === null ? null : value,
      z.coerce
        .number()
        .nonnegative("Target fare cannot be negative")
        .max(1_000_000_000, "Target fare is too large")
        .nullable(),
    ),
    currency: optionalCurrencyCode,
    airline: optionalText(120),
    note: optionalText(500),
  })
  .refine((option) => option.endDate >= option.startDate, {
    message: "End date cannot be before the start date",
    path: ["endDate"],
  });
