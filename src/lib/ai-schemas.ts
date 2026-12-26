import { z } from "zod";

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const timeString = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a valid 24-hour HH:MM time");

export const budgetTierSchema = z.enum(["budget", "comfort", "luxury"]);

export const expenseCategorySchema = z.enum([
  "TRANSPORT",
  "ACCOMMODATION",
  "FOOD",
  "ACTIVITIES",
  "SHOPPING",
  "OTHER",
]);

export const draftActivityKindSchema = z.enum([
  "activity",
  "food",
  "prayer",
  "transport",
  "lodging",
  "other",
]);

export type DraftActivityKind = z.infer<typeof draftActivityKindSchema>;

export const aiDraftActivitySchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(800).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  startTime: timeString,
  endTime: timeString,
  placeId: z.string().trim().max(512).nullable().optional(),
  kind: draftActivityKindSchema.nullable().optional(),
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

export const aiDraftBudgetSchema = z.object({
  totalAmount: z.number().min(0).max(1_000_000_000),
  categoryBudgets: z
    .partialRecord(expenseCategorySchema, z.number().min(0).max(1_000_000_000))
    .optional(),
});

export const aiDraftExpenseSchema = z.object({
  title: z.string().trim().min(1).max(140),
  category: expenseCategorySchema,
  amount: z.number().min(0).max(1_000_000_000),
  date: dateString,
  notes: z.string().trim().max(400).nullable().optional(),
});

export const aiTripDraftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  destinationCity: z.string().trim().max(160).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  timeZone: z.string().trim().max(64).optional(),
  startDate: dateString,
  endDate: dateString,
  dateSuggestions: z.array(aiDateSuggestionSchema).min(1).max(3),
  days: z.array(aiDraftDaySchema).min(1).max(14),
  prayerNotes: z.string().trim().max(600).nullable().optional(),
  halalNotes: z.string().trim().max(600).nullable().optional(),
  budget: aiDraftBudgetSchema.optional(),
  expenses: z.array(aiDraftExpenseSchema).max(40).optional(),
});

export const aiTripDraftRequestSchema = z
  .object({
    prompt: z.string().trim().min(10, "Describe the trip in a little more detail").max(4000),
    context: z.string().trim().max(6000).optional(),
    destination: z.string().trim().max(160).optional(),
    variant: z.coerce.number().int().min(0).max(1000).optional(),
    answers: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(40),
          answer: z.string().trim().max(600),
        }),
      )
      .max(12)
      .optional(),
    startDate: dateString.optional().nullable(),
    endDate: dateString.optional().nullable(),
    travelers: z.coerce.number().int().min(1).max(20).optional(),
    interests: z.array(z.string().trim().max(60)).max(10).optional(),
  })
  .refine(
    (data) => Boolean(data.startDate) === Boolean(data.endDate),
    "Provide both dates or neither",
  );

const halalFoodSchema = z.enum(["strict", "prefer", "none"]);
const prayerStyleSchema = z.enum(["on_time", "jamak", "mixed"]);
const paceSchema = z.enum(["relaxed", "balanced", "packed"]);
const budgetStyleSchema = z.enum(["budget", "comfort", "luxury"]);

export const aiTripClarifyRequestSchema = z.object({
  prompt: z.string().trim().min(10).max(4000),
  context: z.string().trim().max(6000).optional(),
  startDate: dateString.optional().nullable(),
  endDate: dateString.optional().nullable(),
});

export const aiClarifyDetectedSchema = z.object({
  destination: z.string().trim().max(160).nullable(),
  startDate: dateString.nullable(),
  endDate: dateString.nullable(),
  travelers: z.number().int().min(1).max(50).nullable(),
  tripPurpose: z.string().trim().max(120).nullable(),
  halalFood: halalFoodSchema.nullable(),
  prayerStyle: prayerStyleSchema.nullable(),
  pace: paceSchema.nullable(),
  interests: z.array(z.string().trim().max(60)).max(10),
  budgetStyle: budgetStyleSchema.nullable(),
  hasExistingPlan: z.boolean(),
});

export const aiClarifyQuestionSchema = z.object({
  id: z.string().trim().min(1).max(40),
  question: z.string().trim().min(1).max(200),
  why: z.string().trim().max(200),
  type: z.enum(["single", "multi", "text"]),
  options: z.array(z.string().trim().max(80)).max(8),
  required: z.boolean(),
});

export const aiTripClarifySchema = z.object({
  summary: z.string().trim().min(1).max(600),
  detected: aiClarifyDetectedSchema,
  questions: z.array(aiClarifyQuestionSchema).max(7),
  readyToPlan: z.boolean(),
});

export const aiApplyTripDraftSchema = z.object({
  draft: aiTripDraftSchema,
  prompt: z.string().trim().max(4000).optional(),
  context: z.string().trim().max(6000).optional(),
  answers: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(40),
        answer: z.string().trim().max(600),
      }),
    )
    .max(12)
    .optional(),
});

export const aiRevisionRequestSchema = z.object({
  instruction: z.string().trim().min(5).max(1200),
  variant: z.coerce.number().int().min(0).max(1000).optional(),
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
  memoryNotes: z.array(z.string().trim().min(1).max(160)).max(5).optional(),
});

export const aiApplyRevisionSchema = z.object({
  operations: z.array(aiRevisionOperationSchema).min(1).max(20),
  instruction: z.string().trim().max(1200).optional(),
  summary: z.string().trim().max(600).optional(),
  memoryNotes: z.array(z.string().trim().min(1).max(160)).max(5).optional(),
});

export const aiBudgetRequestSchema = z.object({
  totalBudget: z.coerce.number().min(1).max(1_000_000_000).optional(),
  budgetPeriod: z.enum(["trip", "day"]).optional(),
  travelers: z.coerce.number().int().min(1).max(50).optional(),
  style: budgetTierSchema.optional(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/)
    .transform((value) => value.toUpperCase())
    .optional(),
  notes: z.string().trim().max(500).optional(),
});

export const aiExpenseSuggestionRequestSchema = aiBudgetRequestSchema;

export const aiDraftBudgetRequestSchema = aiBudgetRequestSchema.extend({
  draft: aiTripDraftSchema,
});

export const aiDayAllocationSchema = z.object({
  date: dateString,
  amount: z.number().min(0).max(1_000_000_000),
  focus: z.string().trim().max(200),
  transport: z.string().trim().max(240),
  notes: z.string().trim().max(300).nullable().optional(),
});

export const aiBudgetPlanSchema = z.object({
  summary: z.string().trim().min(1).max(600),
  tier: budgetTierSchema,
  tierNotes: z.string().trim().min(1).max(700),
  totalBudget: z.number().min(0).max(1_000_000_000),
  budget: aiDraftBudgetSchema,
  dayAllocations: z.array(aiDayAllocationSchema).min(1).max(21),
  expenses: z.array(aiDraftExpenseSchema).max(60),
  warnings: z.array(z.string().trim().max(500)).max(5),
  suggestions: z.array(z.string().trim().max(500)).max(5),
});

// Backwards-compatible alias for callers that still use the old name.
export const aiExpenseSuggestionSchema = aiBudgetPlanSchema;

export const aiApplyExpenseSuggestionSchema = z.object({
  budget: aiDraftBudgetSchema,
  expenses: z.array(aiDraftExpenseSchema).min(1).max(40),
});

export const aiBillTextRequestSchema = z.object({
  text: z.string().trim().min(5).max(4000),
});

export const aiBillScanResultSchema = z.object({
  isReceipt: z.boolean(),
  title: z.string().trim().max(140),
  amount: z.number().min(0).max(1_000_000_000),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  date: dateString,
  category: expenseCategorySchema,
  notes: z.string().trim().max(400),
  confidence: z.enum(["high", "medium", "low"]),
});

// Simplified schemas sent to the model. Some providers (notably Gemini) reject
// regex, length and array-size constraints as "too many states", so the model
// schema stays permissive and the strict schemas above validate the result.
// Every field is required because some providers (Groq/OpenAI structured
// outputs) reject optional properties. Use an empty string for "not set".
const modelActivitySchema = z.object({
  title: z.string(),
  description: z.string(),
  address: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  placeId: z.string(),
  kind: z.string(),
});

export const aiDraftDayModelSchema = z.object({
  date: z.string(),
  activities: z.array(modelActivitySchema),
});

const modelBudgetSchema = z.object({
  totalAmount: z.number(),
  categoryBudgets: z.object({
    TRANSPORT: z.number(),
    ACCOMMODATION: z.number(),
    FOOD: z.number(),
    ACTIVITIES: z.number(),
    SHOPPING: z.number(),
    OTHER: z.number(),
  }),
});

const modelExpenseSchema = z.object({
  title: z.string(),
  category: expenseCategorySchema,
  amount: z.number(),
  date: z.string(),
  notes: z.string(),
});

export const aiTripDraftModelSchema = z.object({
  title: z.string(),
  description: z.string(),
  destinationCity: z.string(),
  currency: z.string(),
  timeZone: z.string(),
  prayerNotes: z.string(),
  halalNotes: z.string(),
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

const modelDayAllocationSchema = z.object({
  date: z.string(),
  amount: z.number(),
  focus: z.string(),
  transport: z.string(),
  notes: z.string(),
});

export const aiBudgetCoreModelSchema = z.object({
  budget: modelBudgetSchema,
  expenses: z.array(modelExpenseSchema),
  advice: z.string(),
});

export const aiBudgetCoreSchema = z.object({
  budget: aiDraftBudgetSchema,
  expenses: z.array(aiDraftExpenseSchema).max(60),
  advice: z.string().trim().max(800),
});

export const aiBudgetPlanModelSchema = z.object({
  summary: z.string(),
  tier: budgetTierSchema,
  tierNotes: z.string(),
  totalBudget: z.number(),
  budget: modelBudgetSchema,
  dayAllocations: z.array(modelDayAllocationSchema),
  expenses: z.array(modelExpenseSchema),
  warnings: z.array(z.string()),
  suggestions: z.array(z.string()),
});

export const aiBudgetEstimateModelSchema = aiBudgetPlanModelSchema;

export const aiItineraryRevisionModelSchema = z.object({
  summary: z.string(),
  memoryNotes: z.array(z.string()),
  operations: z.array(
    z.object({
      type: z.enum(["add_activity", "update_activity", "delete_activity"]),
      date: z.string(),
      activityId: z.string(),
      title: z.string(),
      description: z.string(),
      address: z.string(),
      startTime: z.string(),
      endTime: z.string(),
    }),
  ),
});

const clarifyDetectedModelSchema = z.object({
  destination: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  travelers: z.number(),
  tripPurpose: z.string(),
  halalFood: z.string(),
  prayerStyle: z.string(),
  pace: z.string(),
  interests: z.array(z.string()),
  budgetStyle: z.string(),
  hasExistingPlan: z.boolean(),
});

const clarifyQuestionModelSchema = z.object({
  id: z.string(),
  question: z.string(),
  why: z.string(),
  type: z.enum(["single", "multi", "text"]),
  options: z.array(z.string()),
  required: z.boolean(),
});

export const aiTripClarifyModelSchema = z.object({
  summary: z.string(),
  detected: clarifyDetectedModelSchema,
  questions: z.array(clarifyQuestionModelSchema),
  readyToPlan: z.boolean(),
});

export const aiExpenseSuggestionModelSchema = aiBudgetPlanModelSchema;

export const aiBillScanModelSchema = z.object({
  isReceipt: z.boolean(),
  title: z.string(),
  amount: z.number(),
  currency: z.string(),
  date: z.string(),
  category: expenseCategorySchema,
  notes: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
});

export const aiHalalLabelModelSchema = z.object({
  isIngredientLabel: z.boolean(),
  productName: z.string(),
  ingredientsText: z.string(),
  ingredientsTextEnglish: z.string(),
  textQuality: z.enum(["good", "partial", "unreadable"]),
  halalLogoDetected: z.boolean(),
  halalLogoDetail: z.string(),
});

export type AiTripDraft = z.infer<typeof aiTripDraftSchema>;
export type AiTripClarify = z.infer<typeof aiTripClarifySchema>;
export type AiDraftActivity = z.infer<typeof aiDraftActivitySchema>;
export type AiDraftBudget = z.infer<typeof aiDraftBudgetSchema>;
export type AiDraftExpense = z.infer<typeof aiDraftExpenseSchema>;
export type AiBudgetPlan = z.infer<typeof aiBudgetPlanSchema>;
export type AiDayAllocation = z.infer<typeof aiDayAllocationSchema>;
export type AiExpenseSuggestion = AiBudgetPlan;
export type AiBillScanResult = z.infer<typeof aiBillScanResultSchema>;
export type AiRevisionOperation = z.infer<typeof aiRevisionOperationSchema>;
export type AiItineraryRevision = z.infer<typeof aiItineraryRevisionSchema>;
