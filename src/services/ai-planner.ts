import { APICallError, generateText, gateway, Output } from "ai";
import { z } from "zod";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import { groq } from "@ai-sdk/groq";
import { prisma } from "../lib/prisma.js";
import { geocodeAddress } from "./geocode.js";
import {
  aiItineraryRevisionModelSchema,
  aiItineraryRevisionSchema,
  aiTripDraftModelSchema,
  aiTripDraftSchema,
  type AiItineraryRevision,
  type AiRevisionOperation,
  type AiTripDraft,
} from "../lib/ai-schemas.js";

type AiProvider = "gateway" | "google" | "openai" | "groq" | "anthropic";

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
}) {
  const candidates = modelCandidates();
  let lastError: unknown;
  let transient = false;

  for (const candidate of candidates) {
    try {
      const { output } = await generateText({
        model: candidate.model,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(20_000),
        providerOptions:
          candidate.provider === "google"
            ? { google: { thinkingConfig: { thinkingLevel: "minimal" } } }
            : undefined,
        output: Output.object({ schema: input.schema }),
        system: input.system,
        prompt: input.prompt,
      });
      if (output) return output;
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

function at(date: string, time: string) {
  return new Date(`${date}T${time}:00.000Z`);
}

function minutes(time: string) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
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
  draft.days = draft.days
    .filter((day) => day.date >= startKey && day.date <= endKey)
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((day) => ({
      ...day,
      activities: [...day.activities]
        .sort((left, right) => minutes(left.startTime) - minutes(right.startTime))
        .map((activity) => {
          if (minutes(activity.endTime) <= minutes(activity.startTime)) {
            throw new Error(
              `The AI returned an invalid time range for "${activity.title}".`,
            );
          }
          return activity;
        }),
    }));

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

  return aiTripDraftSchema.parse(draft);
}

export async function generateTripDraft(input: {
  prompt: string;
  startDate?: string | null;
  endDate?: string | null;
  travelers?: number;
  interests?: string[];
}): Promise<AiTripDraft> {
  if (!aiConfigured()) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const today = new Date().toISOString().slice(0, 10);
  const dateInstruction =
    input.startDate && input.endDate
      ? `Use exactly ${input.startDate} to ${input.endDate} for the itinerary.`
      : "Choose a sensible upcoming date range and include 2-3 date suggestions.";

  const output = await generateStructured({
    schema: aiTripDraftModelSchema,
    system: [
      "You are Musafir-Go's Muslim-friendly travel planner.",
      "Create realistic, well-paced itineraries that respect prayer times, halal food, local travel time and downtime.",
      "Use 2-5 activities per day. Include meals and prayer-friendly breaks where they make sense.",
      "Plan every date from the start date to the end date inclusive, one day object per date.",
      "Use 24-hour times (HH:MM) and ISO dates (YYYY-MM-DD).",
      "Do not invent precise coordinates. Use real venue or district names and addresses when known.",
      "Keep descriptions concise and practical. Never include prices you cannot verify.",
      "Return only the structured itinerary requested.",
    ].join(" "),
    prompt: [
      `Today is ${today}.`,
      `Traveler request: ${input.prompt}`,
      dateInstruction,
      input.travelers ? `Travelers: ${input.travelers}.` : "",
      input.interests?.length
        ? `Interests: ${input.interests.join(", ")}.`
        : "",
      "Use a 3-letter uppercase currency code for the destination.",
      "Make the trip start date and end date match the first and last planned day.",
      "Date suggestions must be within the next 12 months and include a short reason.",
    ]
      .filter(Boolean)
      .join("\n"),
  });

  if (!output) throw new Error("The AI did not return an itinerary.");
  // Providers return "" for unset fields; convert those before strict validation.
  const raw = output as z.infer<typeof aiTripDraftModelSchema>;
  const cleaned = {
    ...raw,
    destinationCity: raw.destinationCity.trim() || null,
    days: raw.days.map((day) => ({
      ...day,
      activities: day.activities.map((activity) => ({
        ...activity,
        description: activity.description.trim() || null,
        address: activity.address.trim() || null,
      })),
    })),
  };
  // normalizeDraft repairs ordering/casing and then validates with the strict schema.
  return normalizeDraft({
    draft: cleaned as AiTripDraft,
    startDate: input.startDate,
    endDate: input.endDate,
  });
}

export async function createTripFromDraft(draft: AiTripDraft, userId: string) {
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

  const activities = normalized.days.flatMap((day) =>
    day.activities.map((activity) => ({
      title: activity.title,
      description: activity.description ?? null,
      address: activity.address ?? null,
      latitude: null,
      longitude: null,
      startTime: at(day.date, activity.startTime),
      endTime: at(day.date, activity.endTime),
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
      userId,
      members: { create: { userId, role: "OWNER" } },
      locations: {
        create: locations.map((location, order) => ({
          ...location,
          order,
        })),
      },
      activities: { create: activities },
    },
    select: { id: true, title: true },
  });

  return trip;
}

export async function generateItineraryRevision(input: {
  tripId: string;
  instruction: string;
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

  const itinerary = trip.activities
    .map((activity) => {
      const date = activity.startTime.toISOString().slice(0, 10);
      const start = activity.startTime.toISOString().slice(11, 16);
      const end = activity.endTime.toISOString().slice(11, 16);
      return `- id=${activity.id} | ${date} ${start}-${end} | ${activity.title}${activity.address ? ` | ${activity.address}` : ""}`;
    })
    .join("\n");

  const output = (await generateStructured({
    schema: aiItineraryRevisionModelSchema,
    system: [
      "You revise an existing travel itinerary.",
      "Return a short summary and a list of operations only.",
      "Use only the activity IDs shown in the current itinerary.",
      "Do not modify locations, expenses, photos or sharing settings.",
      "Keep every activity within the trip dates and use 24-hour times.",
      "Prefer the smallest set of operations that satisfies the request.",
      "Use add_activity for anything new, update_activity only to change an existing item, and delete_activity to remove one.",
      "Every operation must include all fields. Use an empty string for fields that do not apply or should stay unchanged.",
    ].join(" "),
    prompt: [
      `Trip: ${trip.title}`,
      `Dates: ${trip.startDate.toISOString().slice(0, 10)} to ${trip.endDate.toISOString().slice(0, 10)}`,
      trip.destinationCity ? `Destination: ${trip.destinationCity}` : "",
      "Current itinerary:",
      itinerary || "(no activities yet)",
      `Requested change: ${input.instruction}`,
      "Return operations that implement the change.",
    ]
      .filter(Boolean)
      .join("\n"),
  })) as z.infer<typeof aiItineraryRevisionModelSchema>;

  if (!output) throw new Error("The AI did not return any changes.");
  // The model may return explicit nulls for fields that are optional in the
  // strict discriminated union; drop those before validating.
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
  });
}

export async function applyRevision(input: {
  tripId: string;
  operations: AiRevisionOperation[];
}) {
  return prisma.$transaction(async (tx) => {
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

  const byId = new Map(trip.activities.map((activity) => [activity.id, activity]));
  const startKey = trip.startDate.toISOString().slice(0, 10);
  const endKey = trip.endDate.toISOString().slice(0, 10);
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
          startTime: at(operation.date, operation.startTime),
          endTime: at(operation.date, operation.endTime),
          order,
        },
      });
      order += 1;
      continue;
    }

    const activity = byId.get(operation.activityId);
    if (!activity) throw new Error("An activity ID does not belong to this trip.");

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
    if (!hasUpdate) throw new Error("An update_activity operation had no changes.");

    const dateKey = activity.startTime.toISOString().slice(0, 10);
    const startTime =
      operation.startTime !== undefined
        ? at(dateKey, operation.startTime)
        : activity.startTime;
    const endTime =
      operation.endTime !== undefined
        ? at(dateKey, operation.endTime)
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
}
