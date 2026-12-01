import { createHash } from "node:crypto";
import { APICallError, generateText, gateway, Output } from "ai";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import tzlookup from "tz-lookup";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import { groq } from "@ai-sdk/groq";
import { prisma } from "../lib/prisma.js";
import { CACHE_TTL_MS, cached } from "../lib/ttl-cache.js";
import { getPrayerTimings } from "./aladhan.js";
import { geocodeAddress } from "./geocode.js";
import {
  findNearbyActivities,
  findNearbyHalal,
  findNearbyMosques,
  type NearbyPlace,
} from "./places.js";
import {
  aiBillScanModelSchema,
  aiBillScanResultSchema,
  aiBudgetEstimateModelSchema,
  aiExpenseSuggestionModelSchema,
  aiExpenseSuggestionSchema,
  aiItineraryRevisionModelSchema,
  aiItineraryRevisionSchema,
  aiTripClarifyModelSchema,
  aiTripClarifySchema,
  aiTripDraftModelSchema,
  aiTripDraftSchema,
  type AiBillScanResult,
  type AiDraftActivity,
  type AiDraftBudget,
  type AiDraftExpense,
  type AiExpenseSuggestion,
  type AiTripClarify,
  type AiItineraryRevision,
  type AiRevisionOperation,
  type AiTripDraft,
} from "../lib/ai-schemas.js";

type AiProvider = "gateway" | "google" | "openai" | "groq" | "anthropic";

function aiCacheKey(scope: string, value: unknown) {
  return `ai:${scope}:${createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")}`;
}

const PROVIDER_DEFAULT_MODELS: Record<AiProvider, string> = {
  gateway: "anthropic/claude-haiku-5.5",
  google: "gemini-3.1-flash-lite",
  openai: "gpt-4o-mini",
  groq: "qwen/qwen3.8-27b",
  anthropic: "claude-haiku-4.5",
};

function providerFromEnv(): AiProvider | null {
  const explicit = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (
    explicit === "gateway" ||
    explicit === "google" ||
    explicit === "openai" ||
    explicit === "groq" ||
    explicit === "anthropic"
  ) {
    return explicit;
  }

  if (process.env.AI_GATEWAY_API_KEY?.trim()) return "gateway";
  if (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim()
  ) {
    return "google";
  }
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  if (process.env.GROQ_API_KEY?.trim()) return "groq";
  if (process.env.ANTHROPIC_API_KEY?.trim()) return "anthropic";
  return null;
}

function modelIdFor(provider: AiProvider) {
  const configured = process.env.AI_MODEL?.trim();
  if (!configured) return PROVIDER_DEFAULT_MODELS[provider];
  // Allow "provider/model" slugs when the provider is explicit.
  const prefix = `${provider}/`;
  return configured.startsWith(prefix)
    ? configured.slice(prefix.length)
    : configured;
}

function createModel(provider: AiProvider, modelId: string) {
  switch (provider) {
    case "gateway":
      return gateway(modelId);
    case "google":
      return google(modelId);
    case "openai":
      return openai(modelId);
    case "groq":
      return groq(modelId);
    case "anthropic":
      return anthropic(modelId);
  }
}

function resolveModel() {
  const provider = providerFromEnv();
  if (!provider) throw new Error("AI_NOT_CONFIGURED");
  const modelId = modelIdFor(provider);
  return { provider, modelId, model: createModel(provider, modelId) };
}

// Gemini's free tier is capacity-constrained; try healthier models in order.
const GOOGLE_FALLBACK_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-3-flash-preview",
];

const GROQ_FALLBACK_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
];

function modelCandidates() {
  const primary = resolveModel();
  const fallbacks =
    primary.provider === "google"
      ? GOOGLE_FALLBACK_MODELS
      : primary.provider === "groq"
        ? GROQ_FALLBACK_MODELS
        : [];
  if (fallbacks.length === 0) return [primary];

  const ids = [primary.modelId, ...fallbacks].filter(
    (id, index, all) => all.indexOf(id) === index,
  );
  return ids.map((modelId) => ({
    provider: primary.provider,
    modelId,
    model: createModel(primary.provider, modelId),
  }));
}

function isTransientAiError(error: unknown) {
  if (APICallError.isInstance(error)) {
    return [429, 500, 502, 503, 504].includes(error.statusCode ?? 0);
  }
  const message = error instanceof Error ? error.message : "";
  return /abort|timeout|timed out|fetch failed|network|ECONN/i.test(message);
}

async function generateStructured(input: {
  schema: z.ZodTypeAny;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  scope?: string;
}) {
  const candidates = modelCandidates();
  let lastError: unknown;
  let transient = false;

  for (const candidate of candidates) {
    try {
      const result = await generateText({
        model: candidate.model,
        maxRetries: 0,
        maxOutputTokens: input.maxOutputTokens,
        abortSignal: AbortSignal.timeout(20_000),
        providerOptions:
          candidate.provider === "google"
            ? { google: { thinkingConfig: { thinkingLevel: "minimal" } } }
            : undefined,
        output: Output.object({ schema: input.schema }),
        system: input.system,
        prompt: input.prompt,
      });
      if (result.output) {
        const usage = result.usage;
        console.info("AI usage", {
          scope: input.scope ?? "structured",
          provider: candidate.provider,
          model: candidate.modelId,
          inputTokens: usage?.inputTokens,
          outputTokens: usage?.outputTokens,
          totalTokens: usage?.totalTokens,
        });
        return result.output;
      }
    } catch (error) {
      lastError = error;
      transient = isTransientAiError(error);
    }
  }

  if (transient) {
    throw new Error("AI_BUSY");
  }
  throw lastError ?? new Error("The AI did not return a response.");
}

export function aiConfigured() {
  return providerFromEnv() !== null;
}

export function aiModelName() {
  const provider = providerFromEnv();
  if (!provider) return "";
  return `${provider}:${modelIdFor(provider)}`;
}

function dateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function minutes(time: string) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

function roundMoney(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function clampDay(value: string, startKey: string, endKey: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (value < startKey) return startKey;
    if (value > endKey) return endKey;
    return value;
  }
  return startKey;
}

function normalizeBudgetExpenses(input: {
  budget?: AiDraftBudget;
  expenses?: AiDraftExpense[];
  startKey: string;
  endKey: string;
}) {
  const expenses = (input.expenses ?? [])
    .map((expense) => ({
      ...expense,
      title: expense.title.trim(),
      amount: roundMoney(expense.amount),
      date: clampDay(expense.date, input.startKey, input.endKey),
      notes: expense.notes?.trim() || null,
    }))
    .filter((expense) => expense.title.length > 0 && expense.amount > 0);

  const expenseTotal = roundMoney(
    expenses.reduce((sum, expense) => sum + expense.amount, 0),
  );

  const categoryBudgets: Record<string, number> = {};
  for (const [category, amount] of Object.entries(
    input.budget?.categoryBudgets ?? {},
  )) {
    const rounded = roundMoney(amount);
    if (rounded > 0) categoryBudgets[category] = rounded;
  }
  const categoryTotal = roundMoney(
    Object.values(categoryBudgets).reduce((sum, amount) => sum + amount, 0),
  );

  if (!input.budget && expenses.length === 0) {
    return { budget: undefined, expenses };
  }

  const totalAmount = roundMoney(
    Math.max(input.budget?.totalAmount ?? 0, categoryTotal, expenseTotal),
  );

  return {
    budget: {
      totalAmount,
      categoryBudgets:
        Object.keys(categoryBudgets).length > 0 ? categoryBudgets : undefined,
    },
    expenses,
  };
}

function timeZoneOffsetMinutes(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
    .formatToParts(date)
    .reduce<Record<string, string>>((acc, part) => {
      if (part.type !== "literal") acc[part.type] = part.value;
      return acc;
    }, {});
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return (asUtc - date.getTime()) / 60_000;
}

function zonedTimeToUtc(date: string, time: string, timeZone: string) {
  const guess = new Date(`${date}T${time}:00.000Z`);
  try {
    const first = new Date(
      guess.getTime() - timeZoneOffsetMinutes(guess, timeZone) * 60_000,
    );
    return new Date(
      guess.getTime() - timeZoneOffsetMinutes(first, timeZone) * 60_000,
    );
  } catch {
    return guess;
  }
}

function at(date: string, time: string, timeZone = "UTC") {
  return zonedTimeToUtc(date, time, timeZone);
}

function localDateKey(value: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 10);
  }
}

function localTime(value: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(value);
  } catch {
    return value.toISOString().slice(11, 16);
  }
}

function formatClock(totalMinutes: number) {
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(
    totalMinutes % 60,
  ).padStart(2, "0")}`;
}

// Keep days human: no 4am starts, no overlapping stops, and a sane bedtime.
function normalizeTimeline(activities: AiDraftActivity[]) {
  const sorted = [...activities].sort(
    (left, right) => minutes(left.startTime) - minutes(right.startTime),
  );
  const result: AiDraftActivity[] = [];
  let previousEnd = 0;

  for (const activity of sorted) {
    const early = /fajr|sunrise|subuh|dawn/i.test(activity.title);
    const minStart = early ? 4 * 60 + 30 : 7 * 60;
    const maxEnd = 22 * 60 + 30;
    let duration = Math.min(
      Math.max(minutes(activity.endTime) - minutes(activity.startTime), 30),
      240,
    );
    let start = Math.max(minutes(activity.startTime), minStart, previousEnd);

    if (start >= maxEnd) continue;
    if (start + duration > maxEnd) duration = maxEnd - start;
    if (duration < 30) continue;

    const end = start + duration;
    result.push({
      ...activity,
      startTime: formatClock(start),
      endTime: formatClock(end),
    });
    previousEnd = end;
  }

  return result;
}

function timeZoneForCoords(latitude: number, longitude: number) {
  try {
    const zone = tzlookup(latitude, longitude);
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
    return zone;
  } catch {
    return null;
  }
}

async function resolveTripTimeZone(trip: {
  id: string;
  timeZone: string | null;
  destinationLat: number | null;
  destinationLng: number | null;
  destinationCity: string | null;
  locations?: { latitude: number; longitude: number }[];
}) {
  if (trip.timeZone) return trip.timeZone;

  const firstLocation = trip.locations?.[0];
  let zone = firstLocation
    ? timeZoneForCoords(firstLocation.latitude, firstLocation.longitude)
    : null;
  if (!zone && trip.destinationLat != null && trip.destinationLng != null) {
    zone = timeZoneForCoords(trip.destinationLat, trip.destinationLng);
  }
  if (!zone && trip.destinationCity) {
    try {
      const geocoded = await geocodeAddress(trip.destinationCity);
      zone = timeZoneForCoords(geocoded.latitude, geocoded.longitude);
    } catch {
      // Fall back to UTC.
    }
  }

  const resolved = zone ?? "UTC";
  await prisma.trip.update({
    where: { id: trip.id },
    data: { timeZone: resolved },
  });
  return resolved;
}

interface TripAiMemory {
  seedPrompt?: string;
  preferences?: string[];
  history?: {
    at: string;
    instruction: string;
    summary: string;
    notes?: string[];
  }[];
}

function readTripMemory(value: unknown): TripAiMemory {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const memory = value as Record<string, unknown>;
  const strings = (items: unknown[]) =>
    items.filter((item): item is string => typeof item === "string");

  return {
    seedPrompt:
      typeof memory.seedPrompt === "string" ? memory.seedPrompt : undefined,
    preferences: Array.isArray(memory.preferences)
      ? strings(memory.preferences).slice(0, 12)
      : [],
    history: Array.isArray(memory.history)
      ? memory.history
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object",
          )
          .slice(0, 8)
          .map((item) => ({
            at: typeof item.at === "string" ? item.at : "",
            instruction:
              typeof item.instruction === "string" ? item.instruction : "",
            summary: typeof item.summary === "string" ? item.summary : "",
            notes: Array.isArray(item.notes) ? strings(item.notes) : [],
          }))
      : [],
  };
}

function memoryPrompt(memory: TripAiMemory) {
  const lines: string[] = [];
  if (memory.seedPrompt) lines.push(`Original request: ${memory.seedPrompt}`);
  if (memory.preferences?.length) {
    lines.push(`Remembered preferences: ${memory.preferences.join("; ")}`);
  }
  if (memory.history?.length) {
    lines.push("Recent adjustments:");
    for (const entry of memory.history.slice(0, 5)) {
      lines.push(
        `- ${entry.instruction}${entry.summary ? ` -> ${entry.summary}` : ""}`,
      );
    }
  }
  return lines;
}

async function appendTripMemory(
  tripId: string,
  entry: { instruction: string; summary: string; notes?: string[] },
) {
  await prisma.$transaction(async (tx) => {
    const trip = await tx.trip.findUnique({
      where: { id: tripId },
      select: { aiMemory: true },
    });
    if (!trip) return;
    const memory = readTripMemory(trip.aiMemory);
    const preferences = [
      ...new Set([...(memory.preferences ?? []), ...(entry.notes ?? [])]),
    ].slice(0, 12);
    const history = [
      {
        at: new Date().toISOString(),
        instruction: entry.instruction,
        summary: entry.summary,
        notes: entry.notes ?? [],
      },
      ...(memory.history ?? []),
    ].slice(0, 8);
    await tx.trip.update({
      where: { id: tripId },
      data: {
        aiMemory: { ...memory, preferences, history } as Prisma.InputJsonValue,
      },
    });
  });
}

function assertDateRange(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("The AI returned an invalid date range.");
  }
  if (end < start) {
    throw new Error("The AI returned an end date before the start date.");
  }
  if (end.getTime() - start.getTime() > 21 * 24 * 60 * 60_000) {
    throw new Error("Trips longer than 21 days are not supported.");
  }
  return { start, end };
}

function normalizeDraft(input: {
  draft: AiTripDraft;
  startDate?: string | null;
  endDate?: string | null;
}) {
  const draft = { ...input.draft };

  if (input.startDate && input.endDate) {
    draft.startDate = input.startDate;
    draft.endDate = input.endDate;
  }

  const { start, end } = assertDateRange(draft.startDate, draft.endDate);
  const startKey = dateOnly(start);
  const endKey = dateOnly(end);

  draft.currency = draft.currency.toUpperCase();
  if (draft.timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: draft.timeZone }).format();
    } catch {
      draft.timeZone = undefined;
    }
  }
  const daysByDate = new Map<string, AiTripDraft["days"][number]>();
  for (const day of draft.days) {
    if (day.date < startKey || day.date > endKey) continue;
    const existing = daysByDate.get(day.date);
    if (existing) {
      existing.activities = [...existing.activities, ...day.activities];
    } else {
      daysByDate.set(day.date, {
        date: day.date,
        activities: [...day.activities],
      });
    }
  }
  draft.days = [...daysByDate.values()]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((day) => ({
      ...day,
      activities: normalizeTimeline(day.activities).slice(0, 6),
    }))
    .filter((day) => day.activities.length > 0);

  if (draft.days.length === 0) {
    throw new Error("The AI did not return any days inside the selected dates.");
  }

  // When the model chooses the dates, make the trip range match the days it
  // actually planned instead of leaving an empty multi-week window.
  if (!input.startDate || !input.endDate) {
    draft.startDate = draft.days[0].date;
    draft.endDate = draft.days[draft.days.length - 1].date;
  }

  draft.dateSuggestions = draft.dateSuggestions
    .map((suggestion) => {
      assertDateRange(suggestion.startDate, suggestion.endDate);
      return suggestion;
    })
    .slice(0, 3);

  const budgetAndExpenses = normalizeBudgetExpenses({
    budget: draft.budget,
    expenses: draft.expenses,
    startKey: draft.startDate,
    endKey: draft.endDate,
  });
  draft.budget = budgetAndExpenses.budget;
  draft.expenses = budgetAndExpenses.expenses;

  return aiTripDraftSchema.parse(draft);
}

async function loadPrayerContext(input: {
  destination: string;
  startDate?: string | null;
  endDate?: string | null;
}) {
  if (!input.startDate || !input.endDate) return "";
  try {
    const geocoded = await geocodeAddress(input.destination);
    const dates: string[] = [];
    const start = new Date(`${input.startDate}T00:00:00.000Z`);
    const end = new Date(`${input.endDate}T00:00:00.000Z`);
    for (
      let cursor = new Date(start);
      cursor <= end && dates.length < 14;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      dates.push(cursor.toISOString().slice(0, 10));
    }

    const rows = await Promise.all(
      dates.map(async (date) => {
        try {
          const timings = await getPrayerTimings(
            geocoded.latitude,
            geocoded.longitude,
            date,
          );
          return { date, timings };
        } catch {
          return null;
        }
      }),
    );
    const valid = rows.filter(
      (row): row is NonNullable<typeof row> => Boolean(row),
    );
    if (valid.length === 0) return "";

    return [
      `Prayer times (${valid[0].timings.timezone}):`,
      ...valid.map(
        (row) =>
          `${row.date}: Fajr ${row.timings.timings.Fajr}, Dhuhr ${row.timings.timings.Dhuhr}, Asr ${row.timings.timings.Asr}, Maghrib ${row.timings.timings.Maghrib}, Isha ${row.timings.timings.Isha}`,
      ),
    ].join("\n");
  } catch (error) {
    console.error(
      "Prayer context lookup failed:",
      error instanceof Error ? error.message : error,
    );
    return "";
  }
}

async function loadVerifiedPlaces(destination: string) {
  try {
    const geocoded = await geocodeAddress(destination);
    const [activities, halal, mosques] = await Promise.all([
      findNearbyActivities(geocoded.latitude, geocoded.longitude, 8_000, {
        limit: 6,
      }).catch(() => []),
      findNearbyHalal(geocoded.latitude, geocoded.longitude, 8_000).catch(
        () => [],
      ),
      findNearbyMosques(geocoded.latitude, geocoded.longitude, 8_000).catch(
        () => [],
      ),
    ]);

    const format = (place: NearbyPlace, fallback: string) =>
      `- ${place.name} (${place.category ?? fallback}${
        place.rating ? `, ${place.rating.toFixed(1)} stars` : ""
      }) | ${place.address}`;

    return [
      ...new Set([
        ...activities.slice(0, 5).map((place) => format(place, "Activity")),
        ...halal.slice(0, 2).map((place) => format(place, "Halal food")),
        ...mosques.slice(0, 1).map((place) => format(place, "Mosque or surau")),
      ]),
    ]
      .slice(0, 8)
      .join("\n");
  } catch (error) {
    console.error(
      "Verified place lookup failed:",
      error instanceof Error ? error.message : error,
    );
    return "";
  }
}

async function generateBudgetEstimate(input: {
  title: string;
  description: string;
  destinationCity: string | null;
  currency: string;
  startDate: string;
  endDate: string;
  days: AiTripDraft["days"];
  travelers?: number;
  notes?: string;
}): Promise<{ budget?: AiDraftBudget; expenses: AiDraftExpense[] }> {
  const itinerary = input.days
    .map(
      (day) =>
        `${day.date}: ${day.activities
          .map((activity) => `${activity.startTime} ${activity.title}`)
          .join(", ")}`,
    )
    .join("\n");

  try {
    const output = (await generateStructured({
      schema: aiBudgetEstimateModelSchema,
      scope: "budget",
      system: [
        "You are Musafir-Go's travel budget planner.",
        "Estimate a realistic budget and 6-12 itemized expenses in the trip currency.",
        "Category budgets must sum to the total budget. Expenses must fall within the trip dates.",
        "Amounts are estimates, not confirmed prices. Use round numbers.",
        "Respect halal food, prayer and comfort needs. Do not invent bookings.",
        "Every field is required; use an empty string for notes when there is nothing to add.",
      ].join(" "),
      prompt: [
        `Trip: ${input.title}`,
        `Destination: ${input.destinationCity ?? "unknown"}`,
        `Dates: ${input.startDate} to ${input.endDate}`,
        `Currency: ${input.currency}`,
        `Travelers: ${input.travelers ?? 2}`,
        input.description ? `Description: ${input.description}` : "",
        input.notes ? `Extra request: ${input.notes}` : "",
        "Itinerary:",
        itinerary,
        "Return a budget and representative expenses.",
      ]
        .filter(Boolean)
        .join("\n"),
    })) as z.infer<typeof aiBudgetEstimateModelSchema>;

    return normalizeBudgetExpenses({
      budget: output.budget,
      expenses: output.expenses.map((expense) => ({
        ...expense,
        notes: expense.notes.trim() || null,
      })),
      startKey: input.startDate,
      endKey: input.endDate,
    });
  } catch (error) {
    console.error("AI budget estimate failed:", error);
    return { expenses: [] };
  }
}

export async function generateTripClarification(input: {
  prompt: string;
  context?: string;
  startDate?: string | null;
  endDate?: string | null;
}): Promise<AiTripClarify> {
  if (!aiConfigured()) throw new Error("AI_NOT_CONFIGURED");

  const today = new Date().toISOString().slice(0, 10);
  const clarifyCacheKey = aiCacheKey("clarify", {
    prompt: input.prompt,
    context: input.context,
    startDate: input.startDate,
    endDate: input.endDate,
  });
  const output = (await cached(
    clarifyCacheKey,
    CACHE_TTL_MS.aiClarify,
    () => generateStructured({
    schema: aiTripClarifyModelSchema,
    scope: "clarify",
    system: [
      "You are Musafir-Go's trip intake assistant for Muslim travelers.",
      "Analyse the request or a plan pasted from another AI.",
      "Extract what is already known and ask only for missing details that materially change the itinerary.",
      "Always check halal food needs, prayer style (on time vs jamak/qasar), surau/mosque and Jummah needs, trip purpose, travelers, pace, dates or duration, and budget style.",
      "If a plan is pasted, preserve it and identify gaps such as prayer stops or halal food instead of restarting.",
      "Ask at most 6 questions. Use single, multi or text questions with short options.",
      "Include a final open question about anything else to add when useful.",
      "Set readyToPlan true only when the key details are known.",
      "Use the current year or later for any year mentioned.",
      "Every field is required; use an empty string or 0 when unknown. Return only the structured result.",
    ].join(" "),
    prompt: [
      `Today is ${today}.`,
      `Traveler request: ${input.prompt}`,
      input.context ? `Pasted plan or context:\n${input.context}` : "",
      input.startDate && input.endDate
        ? `Dates already selected: ${input.startDate} to ${input.endDate}.`
        : "",
      "Return a short summary, the detected details, and the clarifying questions.",
    ]
      .filter(Boolean)
      .join("\n"),
  }))) as z.infer<typeof aiTripClarifyModelSchema>;

  const detected = output.detected;
  const cleanString = (value: string) => value.trim() || null;
  const cleanDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : null;

  const normalizeHalal = (value: string) => {
    const text = value.toLowerCase();
    if (/strict/.test(text)) return "strict" as const;
    if (/none|no restriction|not (?:required|needed)/.test(text)) {
      return "none" as const;
    }
    if (/halal/.test(text)) return "prefer" as const;
    return null;
  };
  const normalizePrayer = (value: string) => {
    const text = value.toLowerCase();
    if (/jamak|qasar|combined|combine/.test(text)) return "jamak" as const;
    if (/mix|as needed|depends/.test(text)) return "mixed" as const;
    if (/on time|ontime|every prayer|five/.test(text)) {
      return "on_time" as const;
    }
    return null;
  };
  const normalizePace = (value: string) => {
    const text = value.toLowerCase();
    if (/relax|slow|easy/.test(text)) return "relaxed" as const;
    if (/packed|fast|busy/.test(text)) return "packed" as const;
    if (/balance|moderate|normal/.test(text)) return "balanced" as const;
    return null;
  };
  const normalizeBudget = (value: string) => {
    const text = value.toLowerCase();
    if (/budget|cheap|econom/.test(text)) return "budget" as const;
    if (/luxury|premium|high/.test(text)) return "luxury" as const;
    if (/comfort|mid/.test(text)) return "comfort" as const;
    return null;
  };

  const seenIds = new Set<string>();
  const questions = output.questions
    .map((question) => ({
      id: question.id.trim(),
      question: question.question.trim(),
      why: question.why.trim(),
      type: question.type,
      options: question.options
        .map((option) => option.trim())
        .filter(Boolean)
        .slice(0, 8),
      required: Boolean(question.required),
    }))
    .filter((question) => {
      if (!question.id || !question.question || seenIds.has(question.id)) {
        return false;
      }
      seenIds.add(question.id);
      return true;
    })
    .slice(0, 5);

  const hasQuestion = (pattern: RegExp) =>
    questions.some((question) =>
      pattern.test(`${question.id} ${question.question}`),
    );

  const halalFood = normalizeHalal(detected.halalFood);
  const prayerStyle = normalizePrayer(detected.prayerStyle);

  if (
    (halalFood === null || halalFood === "prefer") &&
    !hasQuestion(/halal/i)
  ) {
    questions.unshift({
      id: "halal",
      question: "How strict should halal food be on this trip?",
      why: "So meals and restaurant stops match what you can eat.",
      type: "single",
      options: ["Strict halal", "Halal preferred", "No restriction"],
      required: true,
    });
  }
  if (!prayerStyle && !hasQuestion(/prayer|solat|surau|mosque|jummah|jamak/i)) {
    questions.unshift({
      id: "prayer",
      question: "How would you like to handle prayers?",
      why: "So we can place surau or mosque stops and avoid clashes.",
      type: "single",
      options: [
        "Pray on time",
        "Jamak/qasar when travelling",
        "Mix as needed",
      ],
      required: true,
    });
  }
  if (
    !hasQuestion(/anything else|add.*else|special requirement|additional|notes/i)
  ) {
    if (questions.length >= 7) questions.pop();
    questions.push({
      id: "notes",
      question: "Anything else we should add?",
      why: "Mobility, children, allergies, a special occasion, or a must-see place.",
      type: "text",
      options: [],
      required: false,
    });
  }

  questions.splice(7);
  const requiredOpen = questions.some((question) => question.required);

  return aiTripClarifySchema.parse({
    summary: output.summary.trim(),
    detected: {
      destination: cleanString(detected.destination),
      startDate: cleanDate(input.startDate ?? detected.startDate),
      endDate: cleanDate(input.endDate ?? detected.endDate),
      travelers:
        detected.travelers >= 1 && detected.travelers <= 50
          ? Math.round(detected.travelers)
          : null,
      tripPurpose: cleanString(detected.tripPurpose),
      halalFood,
      prayerStyle,
      pace: normalizePace(detected.pace),
      interests: detected.interests
        .map((interest) => interest.trim())
        .filter(Boolean)
        .slice(0, 10),
      budgetStyle: normalizeBudget(detected.budgetStyle),
      hasExistingPlan: Boolean(input.context) || detected.hasExistingPlan,
    },
    questions,
    readyToPlan: Boolean(output.readyToPlan) && !requiredOpen,
  });
}

interface TripDraftInput {
  prompt: string;
  context?: string;
  destination?: string;
  variant?: number;
  answers?: { id: string; answer: string }[];
  startDate?: string | null;
  endDate?: string | null;
  travelers?: number;
  interests?: string[];
}

export async function generateTripDraft(
  input: TripDraftInput,
): Promise<AiTripDraft> {
  return cached(aiCacheKey("draft", input), CACHE_TTL_MS.aiDraft, () =>
    generateTripDraftUncached(input),
  );
}

async function generateTripDraftUncached(
  input: TripDraftInput,
): Promise<AiTripDraft> {
  if (!aiConfigured()) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const today = new Date().toISOString().slice(0, 10);
  const verifiedPlaces = input.destination
    ? await loadVerifiedPlaces(input.destination)
    : "";
  const prayerContext = input.destination
    ? await loadPrayerContext({
        destination: input.destination,
        startDate: input.startDate,
        endDate: input.endDate,
      })
    : "";

  const dateInstruction =
    input.startDate && input.endDate
      ? `Use exactly ${input.startDate} to ${input.endDate} for the itinerary.`
      : "Choose a sensible upcoming date range and include 2-3 date suggestions.";

  const output = await generateStructured({
    schema: aiTripDraftModelSchema,
    scope: "draft",
    maxOutputTokens: 5000,
    system: [
      "You are Musafir-Go's Muslim-friendly travel planner.",
      "Create realistic, well-paced itineraries that respect prayer times, halal food, local travel time and downtime.",
      "Use 3-4 main activities per day plus prayer and meal stops; keep each day to at most 6 entries. Group nearby places to avoid backtracking.",
      "Include meals at sensible times and a short break around Dhuhr, Asr and Maghrib. On Fridays keep the midday window free for Jummah.",
      "Never schedule activities between 22:30 and 06:30 local time unless the traveler explicitly asks for a sunrise, Fajr or night experience.",
      "Plan every date from the start date to the end date inclusive, one day object per date.",
      "Use 24-hour times (HH:MM) and ISO dates (YYYY-MM-DD). Times are local to the destination.",
      "Include a surau, mosque or prayer break near Dhuhr, Asr, Maghrib and Isha when the day spans those times.",
      "If the traveler allows jamak/qasar, combine prayers where it keeps the day realistic; otherwise avoid scheduling across prayer times.",
      "Include halal food for meals and name halal restaurants or halal areas when known.",
      "If a plan is pasted from another AI, keep its structure and fill the gaps instead of starting over.",
      "Do not invent precise coordinates. Use real venue or district names and addresses when known.",
      "When a list of verified places is provided, prefer those real places and use their exact names and addresses instead of inventing venues.",
      "When exact prayer times are provided, place prayer breaks at those times and do not schedule activities across them.",
      "Return short prayerNotes and halalNotes explaining how the plan handles prayers and halal food.",
      "Keep descriptions concise and practical. Return only the structured itinerary requested.",
    ].join(" "),
    prompt: [
      `Today is ${today}.`,
      `Traveler request: ${input.prompt}`,
      dateInstruction,
      input.travelers ? `Travelers: ${input.travelers}.` : "Assume 2 travelers.",
      input.interests?.length
        ? `Interests: ${input.interests.join(", ")}.`
        : "",
      input.destination ? `Destination from the brief: ${input.destination}.` : "",
      verifiedPlaces
        ? `Verified places near the destination (prefer these real places when they fit; use their exact names and addresses):\n${verifiedPlaces}`
        : "",
      prayerContext
        ? `${prayerContext}\nUse these exact prayer times and do not schedule activities across them.`
        : "",
      input.context ? `Existing plan or context from another AI:\n${input.context}` : "",
      input.answers?.length
        ? `Clarifications from the traveler:\n${input.answers
            .map((answer) => `- ${answer.id}: ${answer.answer}`)
            .join("\n")}`
        : "",
      "Use a 3-letter uppercase currency code for the destination.",
      "Return the destination IANA timezone in timeZone (for example Asia/Jakarta).",
      "Make the trip start date and end date match the first and last planned day.",
      "Date suggestions must be within the next 12 months and include a short reason.",
    ]
      .filter(Boolean)
      .join("\n"),
  });

  if (!output) throw new Error("The AI did not return an itinerary.");
  const raw = output as z.infer<typeof aiTripDraftModelSchema>;
  const cleaned = {
    ...raw,
    destinationCity: raw.destinationCity.trim() || null,
    prayerNotes: raw.prayerNotes.trim() || null,
    halalNotes: raw.halalNotes.trim() || null,
    days: raw.days.map((day) => ({
      ...day,
      activities: day.activities.map((activity) => ({
        ...activity,
        description: activity.description.trim() || null,
        address: activity.address.trim() || null,
      })),
    })),
  };

  const itinerary = normalizeDraft({
    draft: cleaned as AiTripDraft,
    startDate: input.startDate,
    endDate: input.endDate,
  });

  return itinerary;
}

export async function estimateDraftBudget(input: {
  draft: AiTripDraft;
  travelers?: number;
  notes?: string;
}): Promise<{ budget: AiDraftBudget; expenses: AiDraftExpense[] }> {
  const draft = normalizeDraft({ draft: input.draft });
  return cached(
    aiCacheKey("budget", {
      draft,
      travelers: input.travelers,
      notes: input.notes,
    }),
    CACHE_TTL_MS.aiBudget,
    async () => {
      const estimate = await generateBudgetEstimate({
        title: draft.title,
        description: draft.description,
        destinationCity: draft.destinationCity ?? null,
        currency: draft.currency,
        startDate: draft.startDate,
        endDate: draft.endDate,
        days: draft.days,
        travelers: input.travelers,
        notes: input.notes,
      });
      if (!estimate.budget || estimate.expenses.length === 0) {
        throw new Error("The AI did not return a budget.");
      }
      return { budget: estimate.budget, expenses: estimate.expenses };
    },
  );
}

export async function createTripFromDraft(
  draft: AiTripDraft,
  userId: string,
  seedPrompt?: string,
  memoryPreferences: string[] = [],
) {
  const normalized = normalizeDraft({ draft });
  const startDate = new Date(`${normalized.startDate}T00:00:00.000Z`);
  const endDate = new Date(`${normalized.endDate}T00:00:00.000Z`);

  const places = new Map<string, { title: string; address: string }>();
  for (const day of normalized.days) {
    for (const activity of day.activities) {
      const address = activity.address?.trim();
      if (!address) continue;
      if (!places.has(address)) {
        places.set(address, { title: activity.title, address });
      }
    }
  }

  const locations = (
    await Promise.all(
      [...places.values()].slice(0, 12).map(async (place) => {
        try {
          const geocoded = await geocodeAddress(place.address);
          return {
            locationTitle: place.title,
            latitude: geocoded.latitude,
            longitude: geocoded.longitude,
          };
        } catch {
          return null;
        }
      }),
    )
  ).filter((place): place is NonNullable<typeof place> => Boolean(place));

  const firstLocation = locations[0];
  let timeZone = firstLocation
    ? timeZoneForCoords(firstLocation.latitude, firstLocation.longitude)
    : null;
  if (!timeZone && normalized.timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: normalized.timeZone }).format();
      timeZone = normalized.timeZone;
    } catch {
      timeZone = null;
    }
  }
  if (!timeZone && normalized.destinationCity) {
    try {
      const geocoded = await geocodeAddress(normalized.destinationCity);
      timeZone = timeZoneForCoords(geocoded.latitude, geocoded.longitude);
    } catch {
      // Fall back to UTC.
    }
  }
  const resolvedTimeZone = timeZone ?? "UTC";

  const activities = normalized.days.flatMap((day) =>
    day.activities.map((activity) => ({
      title: activity.title,
      description: activity.description ?? null,
      address: activity.address ?? null,
      latitude: null,
      longitude: null,
      startTime: at(day.date, activity.startTime, resolvedTimeZone),
      endTime: at(day.date, activity.endTime, resolvedTimeZone),
      order: 0,
    })),
  ).map((activity, order) => ({ ...activity, order }));

  const trip = await prisma.trip.create({
    data: {
      title: normalized.title,
      description: normalized.description,
      startDate,
      endDate,
      destinationCity: normalized.destinationCity ?? null,
      localCurrency: normalized.currency,
      timeZone: resolvedTimeZone,
      aiMemory: seedPrompt
        ? {
            seedPrompt,
            preferences: [
              ...new Set(
                [
                  ...(draft.prayerNotes ? [draft.prayerNotes] : []),
                  ...(draft.halalNotes ? [draft.halalNotes] : []),
                  ...memoryPreferences,
                ].filter(Boolean),
              ),
            ].slice(0, 12),
            history: [],
          }
        : undefined,
      userId,
      members: { create: { userId, role: "OWNER" } },
      locations: {
        create: locations.map((location, order) => ({
          ...location,
          order,
        })),
      },
      activities: { create: activities },
      budget: normalized.budget
        ? {
            create: {
              currency: normalized.currency,
              totalAmount: normalized.budget.totalAmount,
              categoryBudgets: normalized.budget.categoryBudgets ?? undefined,
            },
          }
        : undefined,
      expenses: normalized.expenses?.length
        ? {
            create: normalized.expenses.map((expense) => ({
              title: expense.title,
              amount: expense.amount,
              currency: normalized.currency,
              category: expense.category,
              expenseDate: at(expense.date, "12:00", resolvedTimeZone),
              notes: expense.notes ?? null,
            })),
          }
        : undefined,
    },
    select: { id: true, title: true },
  });

  return trip;
}

export async function generateItineraryRevision(input: {
  tripId: string;
  instruction: string;
  variant?: number;
}): Promise<AiItineraryRevision> {
  if (!aiConfigured()) throw new Error("AI_NOT_CONFIGURED");

  const trip = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: {
      id: true,
      title: true,
      startDate: true,
      endDate: true,
      destinationCity: true,
      timeZone: true,
      destinationLat: true,
      destinationLng: true,
      aiMemory: true,
      locations: { select: { latitude: true, longitude: true }, take: 1 },
      activities: {
        orderBy: [{ startTime: "asc" }, { order: "asc" }],
        select: {
          id: true,
          title: true,
          description: true,
          address: true,
          startTime: true,
          endTime: true,
          order: true,
        },
      },
    },
  });
  if (!trip) throw new Error("Trip not found");

  const timeZone = await resolveTripTimeZone(trip);
  const memory = readTripMemory(trip.aiMemory);

  const itinerary = trip.activities
    .map((activity) => {
      const date = localDateKey(activity.startTime, timeZone);
      const start = localTime(activity.startTime, timeZone);
      const end = localTime(activity.endTime, timeZone);
      return `- id=${activity.id} | ${date} ${start}-${end} | ${activity.title}${activity.address ? ` | ${activity.address}` : ""}`;
    })
    .join("\n");

  const revisionCacheKey = aiCacheKey("revision", {
    tripId: input.tripId,
    instruction: input.instruction,
    variant: input.variant ?? 0,
    timeZone,
    memory,
    activities: trip.activities.map((activity) => ({
      id: activity.id,
      title: activity.title,
      description: activity.description,
      address: activity.address,
      startTime: activity.startTime.toISOString(),
      endTime: activity.endTime.toISOString(),
    })),
  });
  const output = (await cached(
    revisionCacheKey,
    CACHE_TTL_MS.aiRevision,
    () => generateStructured({
    schema: aiItineraryRevisionModelSchema,
    scope: "revision",
    system: [
      "You revise an existing travel itinerary.",
      "Return a short summary, a list of operations, and up to 5 short durable preferences the traveler expressed (memoryNotes).",
      "Use only the activity IDs shown in the current itinerary.",
      "Do not modify locations, expenses, photos or sharing settings.",
      "Keep every activity within the trip dates and use 24-hour local times.",
      "Times are in the destination timezone.",
      "Never schedule activities between 22:30 and 06:30 local time unless the traveler explicitly asks for a sunrise, Fajr or night experience.",
      "Respect the remembered prayer and halal food preferences. Include surau or mosque stops when a change crosses prayer time, and use halal places for meals.",
      "Prefer the smallest set of operations that satisfies the request.",
      "Use add_activity for anything new, update_activity only to change an existing item, and delete_activity to remove one.",
      "Every operation must include all fields. Use an empty string for fields that do not apply or should stay unchanged.",
    ].join(" "),
    prompt: [
      `Trip: ${trip.title}`,
      `Dates: ${dateOnly(trip.startDate)} to ${dateOnly(trip.endDate)}`,
      `Timezone: ${timeZone}`,
      trip.destinationCity ? `Destination: ${trip.destinationCity}` : "",
      ...memoryPrompt(memory),
      "Current itinerary:",
      itinerary || "(no activities yet)",
      `Requested change: ${input.instruction}`,
      "Return operations that implement the change. Put durable preferences (pace, food, prayer, budget style) in memoryNotes.",
    ]
      .filter(Boolean)
      .join("\n"),
  }))) as z.infer<typeof aiItineraryRevisionModelSchema>;

  if (!output) throw new Error("The AI did not return any changes.");
  const operations = output.operations.map((operation) => {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(operation)) {
      if (key === "type") {
        cleaned.type = value;
        continue;
      }
      if (typeof value === "string" && value.trim() !== "") {
        cleaned[key] = value;
      }
    }
    return cleaned;
  });
  return aiItineraryRevisionSchema.parse({
    summary: output.summary,
    operations,
    memoryNotes: output.memoryNotes
      .map((note) => note.trim())
      .filter(Boolean)
      .slice(0, 5),
  });
}

export async function applyRevision(input: {
  tripId: string;
  operations: AiRevisionOperation[];
  instruction?: string;
  summary?: string;
  memoryNotes?: string[];
}) {
  const meta = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: {
      id: true,
      timeZone: true,
      destinationLat: true,
      destinationLng: true,
      destinationCity: true,
      locations: { select: { latitude: true, longitude: true }, take: 1 },
    },
  });
  if (!meta) throw new Error("Trip not found");
  const timeZone = await resolveTripTimeZone(meta);

  const result = await prisma.$transaction(async (tx) => {
    const trip = await tx.trip.findUnique({
      where: { id: input.tripId },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        activities: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            order: true,
          },
        },
      },
    });
    if (!trip) throw new Error("Trip not found");

    const byId = new Map(
      trip.activities.map((activity) => [activity.id, activity]),
    );
    const startKey = dateOnly(trip.startDate);
    const endKey = dateOnly(trip.endDate);
    let order = trip.activities.length;

    for (const operation of input.operations) {
      if (operation.type === "add_activity") {
        if (operation.date < startKey || operation.date > endKey) {
          throw new Error("An added activity is outside the trip dates.");
        }
        if (minutes(operation.endTime) <= minutes(operation.startTime)) {
          throw new Error("An added activity has an invalid time range.");
        }
        await tx.itineraryActivity.create({
          data: {
            tripId: trip.id,
            title: operation.title,
            description: operation.description ?? null,
            address: operation.address ?? null,
            startTime: at(operation.date, operation.startTime, timeZone),
            endTime: at(operation.date, operation.endTime, timeZone),
            order,
          },
        });
        order += 1;
        continue;
      }

      const activity = byId.get(operation.activityId);
      if (!activity) {
        throw new Error("An activity ID does not belong to this trip.");
      }

      if (operation.type === "delete_activity") {
        await tx.itineraryActivity.delete({ where: { id: activity.id } });
        byId.delete(activity.id);
        continue;
      }

      const hasUpdate =
        operation.title !== undefined ||
        operation.description !== undefined ||
        operation.address !== undefined ||
        operation.startTime !== undefined ||
        operation.endTime !== undefined;
      if (!hasUpdate) {
        throw new Error("An update_activity operation had no changes.");
      }

      const dateKey = localDateKey(activity.startTime, timeZone);
      const startTime =
        operation.startTime !== undefined
          ? at(dateKey, operation.startTime, timeZone)
          : activity.startTime;
      const endTime =
        operation.endTime !== undefined
          ? at(dateKey, operation.endTime, timeZone)
          : activity.endTime;
      if (endTime <= startTime) {
        throw new Error("An updated activity has an invalid time range.");
      }

      await tx.itineraryActivity.update({
        where: { id: activity.id },
        data: {
          ...(operation.title !== undefined ? { title: operation.title } : {}),
          ...(operation.description !== undefined
            ? { description: operation.description ?? null }
            : {}),
          ...(operation.address !== undefined
            ? { address: operation.address ?? null }
            : {}),
          startTime,
          endTime,
        },
      });
    }

    return { applied: input.operations.length };
  });

  if (input.instruction && input.summary) {
    await appendTripMemory(input.tripId, {
      instruction: input.instruction,
      summary: input.summary,
      notes: input.memoryNotes,
    });
  }

  return result;
}

export async function generateExpenseSuggestion(input: {
  tripId: string;
  travelers?: number;
  style?: "budget" | "comfort" | "luxury";
  notes?: string;
}): Promise<AiExpenseSuggestion> {
  if (!aiConfigured()) throw new Error("AI_NOT_CONFIGURED");

  const trip = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: {
      id: true,
      title: true,
      description: true,
      startDate: true,
      endDate: true,
      destinationCity: true,
      localCurrency: true,
      travelers: true,
      timeZone: true,
      destinationLat: true,
      destinationLng: true,
      aiMemory: true,
      locations: { select: { latitude: true, longitude: true }, take: 1 },
      activities: {
        orderBy: { startTime: "asc" },
        select: { title: true, startTime: true },
      },
      expenses: {
        select: { title: true, amount: true, category: true, expenseDate: true },
      },
      budget: {
        select: { currency: true, totalAmount: true, categoryBudgets: true },
      },
    },
  });
  if (!trip) throw new Error("Trip not found");

  const timeZone = await resolveTripTimeZone(trip);
  const memory = readTripMemory(trip.aiMemory);
  const currency = trip.localCurrency ?? trip.budget?.currency ?? "MYR";
  const startKey = dateOnly(trip.startDate);
  const endKey = dateOnly(trip.endDate);
  const travelers = input.travelers ?? (trip.travelers.length || 1);
  const style = input.style ?? "comfort";

  const itinerary = trip.activities
    .map(
      (activity) =>
        `- ${localDateKey(activity.startTime, timeZone)} ${localTime(activity.startTime, timeZone)} ${activity.title}`,
    )
    .join("\n");
  const existing = trip.expenses
    .map(
      (expense) =>
        `- ${dateOnly(expense.expenseDate)} ${expense.category} ${Number(expense.amount).toFixed(2)} ${expense.title}`,
    )
    .join("\n");

  const expenseCacheKey = aiCacheKey("expense", {
    tripId: input.tripId,
    style,
    travelers,
    notes: input.notes,
    currency,
    startKey,
    endKey,
    itinerary,
    existing,
    memory,
  });
  const output = (await cached(
    expenseCacheKey,
    CACHE_TTL_MS.aiBudget,
    () => generateStructured({
    schema: aiExpenseSuggestionModelSchema,
    scope: "expense",
    system: [
      "You are Musafir-Go's travel budget planner.",
      "Suggest a realistic budget and itemized expenses for the trip.",
      "Use the trip currency and round amounts sensibly.",
      "Category budgets must sum to the total budget.",
      "Expenses must fall within the trip dates.",
      "Use 6-12 representative expenses covering transport, accommodation, food, activities, shopping and other.",
      "Amounts are estimates, not confirmed prices. Do not invent bookings or claim a price is confirmed.",
      "Respect the traveler's pace, food, prayer and comfort preferences.",
      "Every field is required; use an empty string for notes when there is nothing to add.",
    ].join(" "),
    prompt: [
      `Trip: ${trip.title}`,
      `Destination: ${trip.destinationCity ?? "unknown"}`,
      `Dates: ${startKey} to ${endKey}`,
      `Travelers: ${travelers}`,
      `Style: ${style}`,
      `Currency: ${currency}`,
      trip.description ? `Trip description: ${trip.description}` : "",
      ...memoryPrompt(memory),
      input.notes ? `Extra request: ${input.notes}` : "",
      "Itinerary:",
      itinerary || "(no activities yet)",
      existing ? `Existing expenses (do not duplicate these):\n${existing}` : "",
      "Return a summary, a budget, and the suggested expenses.",
    ]
      .filter(Boolean)
      .join("\n"),
  }))) as z.infer<typeof aiExpenseSuggestionModelSchema>;

  const normalized = normalizeBudgetExpenses({
    budget: output.budget,
    expenses: output.expenses.map((expense) => ({
      ...expense,
      notes: expense.notes.trim() || null,
    })),
    startKey,
    endKey,
  });
  if (!normalized.budget || normalized.expenses.length === 0) {
    throw new Error("The AI did not return any expenses.");
  }

  return aiExpenseSuggestionSchema.parse({
    summary: output.summary.trim(),
    budget: normalized.budget,
    expenses: normalized.expenses,
  });
}

export async function applyExpenseSuggestion(input: {
  tripId: string;
  budget: AiDraftBudget;
  expenses: AiDraftExpense[];
}) {
  const meta = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: {
      id: true,
      localCurrency: true,
      timeZone: true,
      destinationLat: true,
      destinationLng: true,
      destinationCity: true,
      locations: { select: { latitude: true, longitude: true }, take: 1 },
    },
  });
  if (!meta) throw new Error("Trip not found");
  const timeZone = await resolveTripTimeZone(meta);
  const currency = meta.localCurrency ?? "MYR";

  return prisma.$transaction(async (tx) => {
    const trip = await tx.trip.findUnique({
      where: { id: input.tripId },
      select: {
        id: true,
        expenses: {
          select: { title: true, amount: true, expenseDate: true },
        },
      },
    });
    if (!trip) throw new Error("Trip not found");

    const existing = new Set(
      trip.expenses.map(
        (expense) =>
          `${expense.title.toLowerCase()}|${dateOnly(expense.expenseDate)}|${Number(expense.amount).toFixed(2)}`,
      ),
    );
    const toCreate = input.expenses.filter(
      (expense) =>
        !existing.has(
          `${expense.title.toLowerCase()}|${expense.date}|${expense.amount.toFixed(2)}`,
        ),
    );

    await tx.tripBudget.upsert({
      where: { tripId: input.tripId },
      create: {
        tripId: input.tripId,
        currency,
        totalAmount: input.budget.totalAmount,
        categoryBudgets: input.budget.categoryBudgets ?? Prisma.JsonNull,
      },
      update: {
        currency,
        totalAmount: input.budget.totalAmount,
        categoryBudgets: input.budget.categoryBudgets ?? Prisma.JsonNull,
      },
    });

    if (toCreate.length > 0) {
      await tx.tripExpense.createMany({
        data: toCreate.map((expense) => ({
          tripId: input.tripId,
          title: expense.title,
          amount: expense.amount,
          currency,
          category: expense.category,
          expenseDate: at(expense.date, "12:00", timeZone),
          notes: expense.notes ?? null,
        })),
      });
    }

    return {
      created: toCreate.length,
      skipped: input.expenses.length - toCreate.length,
      updatedBudget: true,
    };
  });
}

const GOOGLE_VISION_FALLBACKS = [
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.1-flash-lite-preview",
];

function visionCandidates() {
  const configured = process.env.AI_VISION_MODEL?.trim();
  if (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim()
  ) {
    const ids = [
      configured || "gemini-3.1-flash-lite",
      ...GOOGLE_VISION_FALLBACKS,
    ].filter((id, index, all) => all.indexOf(id) === index);
    return ids.map((modelId) => ({
      provider: "google" as const,
      modelId,
      model: google(modelId),
    }));
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    const modelId = configured || "gpt-4o-mini";
    return [
      { provider: "openai" as const, modelId, model: openai(modelId) },
    ];
  }
  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    const modelId = configured || "claude-haiku-4.5";
    return [
      { provider: "anthropic" as const, modelId, model: anthropic(modelId) },
    ];
  }
  if (process.env.AI_GATEWAY_API_KEY?.trim()) {
    const modelId = configured || "google/gemini-3.1-flash-lite";
    return [
      { provider: "gateway" as const, modelId, model: gateway(modelId) },
    ];
  }
  return [];
}

export function aiVisionConfigured() {
  return visionCandidates().length > 0;
}

function normalizeBillDate(value: string, fallback: string) {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const match = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) {
    const [, first, second, year] = match;
    const dayFirst = `${year}-${second.padStart(2, "0")}-${first.padStart(2, "0")}`;
    const monthFirst = `${year}-${first.padStart(2, "0")}-${second.padStart(2, "0")}`;
    // Receipts are usually day-first; prefer the valid interpretation.
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayFirst)) return dayFirst;
    if (/^\d{4}-\d{2}-\d{2}$/.test(monthFirst)) return monthFirst;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) return dateOnly(parsed);
  return fallback;
}

function toBillScanResult(
  output: z.infer<typeof aiBillScanModelSchema>,
  fallbackCurrency: string,
  fallbackDate: string,
): AiBillScanResult {
  const amount = roundMoney(output.amount);
  if (!output.isReceipt || amount <= 0) throw new Error("AI_NOT_A_RECEIPT");
  const rawCurrency = output.currency.trim().toUpperCase();
  return aiBillScanResultSchema.parse({
    isReceipt: true,
    title: output.title.trim() || "Bill",
    amount,
    currency: /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : fallbackCurrency,
    date: normalizeBillDate(output.date, fallbackDate),
    category: output.category,
    notes: output.notes.trim(),
    confidence: output.confidence,
  });
}

export async function scanBillImage(input: {
  buffer: Buffer;
  mediaType: string;
  tripId: string;
}): Promise<AiBillScanResult> {
  const imageHash = createHash("sha256").update(input.buffer).digest("hex");
  return cached(
    aiCacheKey("vision", {
      tripId: input.tripId,
      mediaType: input.mediaType,
      imageHash,
    }),
    CACHE_TTL_MS.aiBill,
    () => scanBillImageUncached(input),
  );
}

async function scanBillImageUncached(input: {
  buffer: Buffer;
  mediaType: string;
  tripId: string;
}): Promise<AiBillScanResult> {
  const candidates = visionCandidates();
  if (candidates.length === 0) throw new Error("AI_VISION_NOT_CONFIGURED");

  const trip = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      localCurrency: true,
    },
  });
  if (!trip) throw new Error("Trip not found");

  const startKey = dateOnly(trip.startDate);
  const fallbackCurrency = trip.localCurrency ?? "MYR";

  const messages = [
    {
      role: "user" as const,
      content: [
        {
          type: "text" as const,
          text: [
            "Read this photo of a bill, receipt or expense.",
            "Extract the merchant or short description, the total actually paid, currency, date, and the best expense category.",
            "Categories: TRANSPORT (flights, taxis, fuel, parking), ACCOMMODATION (hotels, rentals), FOOD (meals, cafes, groceries), ACTIVITIES (tickets, tours, entrance fees), SHOPPING (souvenirs, gifts), OTHER (visa, insurance, misc).",
            "Use the total paid, not a subtotal or a single tax line.",
            "Use a 3-letter uppercase currency code. If the currency is not visible, use " +
              fallbackCurrency +
              ".",
            "Return the date as YYYY-MM-DD. If the date is unreadable, use " +
              startKey +
              ".",
            "Set isReceipt=false if the image is not a bill or receipt.",
            "Every field is required; use an empty string for notes when unknown.",
          ].join(" "),
        },
        {
          type: "file" as const,
          mediaType: input.mediaType,
          data: input.buffer,
        },
      ],
    },
  ];

  let output: z.infer<typeof aiBillScanModelSchema> | null = null;
  let lastError: unknown = null;
  let sawTransient = false;

  for (let round = 0; round < 2 && !output; round += 1) {
    const roundCandidates =
      round === 0 ? candidates.slice(0, 3) : candidates.slice(0, 2);
    for (const candidate of roundCandidates) {
      try {
        const result = await generateText({
          model: candidate.model,
          maxRetries: 0,
          maxOutputTokens: 1500,
          abortSignal: AbortSignal.timeout(12_000),
          providerOptions:
            candidate.provider === "google"
              ? { google: { thinkingConfig: { thinkingLevel: "minimal" } } }
              : undefined,
          output: Output.object({ schema: aiBillScanModelSchema }),
          messages,
        });
        if (result.output) {
          const usage = result.usage;
          console.info("AI usage", {
            scope: "vision",
            provider: candidate.provider,
            model: candidate.modelId,
            inputTokens: usage?.inputTokens,
            outputTokens: usage?.outputTokens,
            totalTokens: usage?.totalTokens,
          });
          output = result.output;
          break;
        }
      } catch (error) {
        lastError = error;
        if (isTransientAiError(error)) sawTransient = true;
        console.error(
          "Bill scan attempt failed:",
          candidate.modelId,
          error instanceof Error ? error.message : error,
        );
      }
    }
    if (!output && round === 0) {
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }

  if (!output) {
    if (sawTransient) throw new Error("AI_BUSY");
    throw lastError ?? new Error("The AI could not read this image.");
  }

  return toBillScanResult(output, fallbackCurrency, startKey);
}

export async function parseBillText(input: {
  text: string;
  tripId: string;
}): Promise<AiBillScanResult> {
  return cached(
    aiCacheKey("bill-text", { tripId: input.tripId, text: input.text }),
    CACHE_TTL_MS.aiBill,
    () => parseBillTextUncached(input),
  );
}

async function parseBillTextUncached(input: {
  text: string;
  tripId: string;
}): Promise<AiBillScanResult> {
  const trip = await prisma.trip.findUnique({
    where: { id: input.tripId },
    select: { startDate: true, localCurrency: true },
  });
  if (!trip) throw new Error("Trip not found");

  const startKey = dateOnly(trip.startDate);
  const fallbackCurrency = trip.localCurrency ?? "MYR";

  const output = (await generateStructured({
    schema: aiBillScanModelSchema,
    scope: "bill-text",
    maxOutputTokens: 1200,
    system: [
      "You read text copied from a bill, receipt or expense.",
      "Extract the merchant or short description, the total actually paid, currency, date and best category.",
      "Categories: TRANSPORT (flights, taxis, fuel, parking), ACCOMMODATION (hotels, rentals), FOOD (meals, cafes, groceries), ACTIVITIES (tickets, tours, entrance fees), SHOPPING (souvenirs, gifts), OTHER (visa, insurance, misc).",
      "Use the total paid, not a subtotal or a single tax line.",
      "Use a 3-letter uppercase currency code. If the currency is not visible, use " +
        fallbackCurrency +
        ".",
      "Return the date as YYYY-MM-DD. If the date is unreadable, use " +
        startKey +
        ".",
      "Set isReceipt=false if the text is not a bill or receipt.",
      "Every field is required; use an empty string for notes when unknown.",
    ].join(" "),
    prompt: `Bill text:\n${input.text}`,
  })) as z.infer<typeof aiBillScanModelSchema>;

  return toBillScanResult(output, fallbackCurrency, startKey);
}
