import { z } from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const timeString = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a valid 24-hour HH:MM time");

export const aiDraftActivitySchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(800).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  startTime: timeString,
  endTime: timeString,
});

export const aiDraftDaySchema = z.object({
  date: dateString,
  activities: z.array(aiDraftActivitySchema).min(1).max(8),
});

export const aiDateSuggestionSchema = z.object({
  startDate: dateString,
  endDate: dateString,
  reason: z.string().trim().min(1).max(300),
});

export const aiTripDraftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  destinationCity: z.string().trim().max(160).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  startDate: dateString,
  endDate: dateString,
  dateSuggestions: z.array(aiDateSuggestionSchema).min(1).max(3),
  days: z.array(aiDraftDaySchema).min(1).max(14),
});

export const aiTripDraftRequestSchema = z
  .object({
    prompt: z.string().trim().min(10, "Describe the trip in a little more detail").max(2000),
    startDate: dateString.optional().nullable(),
    endDate: dateString.optional().nullable(),
    travelers: z.coerce.number().int().min(1).max(20).optional(),
    interests: z.array(z.string().trim().max(60)).max(10).optional(),
  })
  .refine(
    (data) => Boolean(data.startDate) === Boolean(data.endDate),
    "Provide both dates or neither",
  );

export const aiApplyTripDraftSchema = z.object({
  draft: aiTripDraftSchema,
});

export const aiRevisionRequestSchema = z.object({
  instruction: z.string().trim().min(5).max(1200),
});

const updateActivitySchema = z.object({
  type: z.literal("update_activity"),
  activityId: z.string().min(1),
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().max(800).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  startTime: timeString.optional(),
  endTime: timeString.optional(),
});

export const aiRevisionOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add_activity"),
    date: dateString,
    title: z.string().trim().min(1).max(140),
    description: z.string().trim().max(800).nullable().optional(),
    address: z.string().trim().max(240).nullable().optional(),
    startTime: timeString,
    endTime: timeString,
  }),
  updateActivitySchema,
  z.object({
    type: z.literal("delete_activity"),
    activityId: z.string().min(1),
  }),
]);

export const aiItineraryRevisionSchema = z.object({
  summary: z.string().trim().min(1).max(600),
  operations: z.array(aiRevisionOperationSchema).min(1).max(20),
});

export const aiApplyRevisionSchema = z.object({
  operations: z.array(aiRevisionOperationSchema).min(1).max(20),
});

// Simplified schemas sent to the model. Some providers (notably Gemini) reject
// regex, length and array-size constraints as "too many states", so the model
// schema stays permissive and the strict schemas above validate the result.
const modelActivitySchema = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  startTime: z.string(),
  endTime: z.string(),
});

export const aiTripDraftModelSchema = z.object({
  title: z.string(),
  description: z.string(),
  destinationCity: z.string().nullable().optional(),
  currency: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  dateSuggestions: z.array(
    z.object({
      startDate: z.string(),
      endDate: z.string(),
      reason: z.string(),
    }),
  ),
  days: z.array(
    z.object({
      date: z.string(),
      activities: z.array(modelActivitySchema),
    }),
  ),
});

export const aiItineraryRevisionModelSchema = z.object({
  summary: z.string(),
  operations: z.array(
    z.object({
      type: z.enum(["add_activity", "update_activity", "delete_activity"]),
      date: z.string().nullable().optional(),
      activityId: z.string().nullable().optional(),
      title: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      address: z.string().nullable().optional(),
      startTime: z.string().nullable().optional(),
      endTime: z.string().nullable().optional(),
    }),
  ),
});

export type AiTripDraft = z.infer<typeof aiTripDraftSchema>;
export type AiRevisionOperation = z.infer<typeof aiRevisionOperationSchema>;
export type AiItineraryRevision = z.infer<typeof aiItineraryRevisionSchema>;
