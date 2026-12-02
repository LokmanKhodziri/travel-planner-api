import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPlaceCatalogueForPrompt,
  groundDraftActivities,
  linkDraftToCatalogue,
  mergeVerifiedPlaces,
  normalizePlaceKey,
  resolveVerifiedPlace,
  verifiedPlaceFromNearby,
  type VerifiedPlace,
} from "../lib/place-catalogue.js";
import type { AiTripDraft } from "../lib/ai-schemas.js";

const cafe: VerifiedPlace = {
  placeId: "place-cafe",
  name: "Nasi Lemak Corner",
  address: "12 Jalan Food, Hat Yai",
  location: { lat: 7.0, lng: 100.4 },
  category: "Halal food",
  halalStatus: "reported",
  verificationSource: "places-search:halal-keyword",
};

const museum: VerifiedPlace = {
  placeId: "place-museum",
  name: "Hat Yai Museum",
  address: "1 Museum Road, Hat Yai",
  location: { lat: 7.01, lng: 100.5 },
  category: "Museum",
  halalStatus: "unknown",
  openingHours: ["Monday: 9:00 AM – 5:00 PM"],
};

test("nearby places become verified places with a separate halal signal", () => {
  const place = verifiedPlaceFromNearby(
    {
      id: "abc",
      name: "Test Cafe",
      address: "Somewhere",
      latitude: 1,
      longitude: 2,
      category: "Cafe",
      about: "",
    },
    {
      category: "Halal food",
      halalStatus: "reported",
      verificationSource: "keyword",
    },
  );
  assert.equal(place.placeId, "abc");
  assert.equal(place.halalStatus, "reported");
  assert.equal(place.location.lat, 1);
});

test("duplicate place IDs merge without weakening halal status", () => {
  const merged = mergeVerifiedPlaces([
    [{ ...museum, halalStatus: "unknown" }],
    [{ ...museum, halalStatus: "reported" }],
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].halalStatus, "reported");
});

test("places resolve by ID, exact name or address", () => {
  assert.equal(
    resolveVerifiedPlace([museum], { placeId: "place-museum" })?.name,
    "Hat Yai Museum",
  );
  assert.equal(
    resolveVerifiedPlace([museum], { title: "Hat Yai Museum" })?.placeId,
    "place-museum",
  );
  assert.equal(
    resolveVerifiedPlace([museum], { address: "1 Museum Road, Hat Yai" })
      ?.placeId,
    "place-museum",
  );
});

test("place names normalize punctuation and case", () => {
  assert.equal(normalizePlaceKey("  Nasi Lemak Corner! "), "nasi lemak corner");
});

test("the prompt catalogue includes the usable place ID", () => {
  const text = formatPlaceCatalogueForPrompt([museum, cafe]);
  assert.match(text, /\[place-museum\] Hat Yai Museum/);
  assert.match(text, /\[place-cafe\]/);
});

test("draft IDs are linked to the catalogue or cleared", () => {
  const draft: AiTripDraft = {
    title: "Places",
    description: "Test",
    destinationCity: "Hat Yai",
    currency: "THB",
    timeZone: "Asia/Bangkok",
    startDate: "2026-12-08",
    endDate: "2026-12-08",
    dateSuggestions: [
      { startDate: "2026-12-08", endDate: "2026-12-08", reason: "Test" },
    ],
    days: [
      {
        date: "2026-12-08",
        activities: [
          {
            title: "Hat Yai Museum",
            description: null,
            address: "",
            startTime: "09:00",
            endTime: "10:00",
            placeId: "invented",
            kind: "activity",
          },
          {
            title: "Invented Cafe",
            description: null,
            address: "Unknown Road",
            startTime: "10:30",
            endTime: "11:00",
            placeId: "also-invented",
            kind: "food",
          },
        ],
      },
    ],
  };

  const linked = linkDraftToCatalogue(draft, [museum, cafe]);
  assert.equal(linked.days[0].activities[0].placeId, "place-museum");
  assert.equal(linked.days[0].activities[1].placeId, null);
});

test("generic stops are grounded in matching verified places", () => {
  const beach: VerifiedPlace = {
    placeId: "place-beach",
    name: "Patong Beach",
    address: "Patong, Phuket",
    location: { lat: 7.9, lng: 98.3 },
    category: "Beach",
    halalStatus: "unknown",
  };
  const draft: AiTripDraft = {
    title: "Grounding",
    description: "Test",
    destinationCity: "Phuket",
    currency: "THB",
    timeZone: "Asia/Bangkok",
    startDate: "2026-12-08",
    endDate: "2026-12-08",
    dateSuggestions: [
      { startDate: "2026-12-08", endDate: "2026-12-08", reason: "Test" },
    ],
    days: [
      {
        date: "2026-12-08",
        activities: [
          {
            title: "Museum Visit",
            description: null,
            address: null,
            startTime: "09:00",
            endTime: "10:00",
            kind: "activity",
          },
          {
            title: "Breakfast (Halal)",
            description: null,
            address: null,
            startTime: "10:30",
            endTime: "11:00",
            kind: "food",
          },
          {
            title: "Patong Beach Walk",
            description: null,
            address: null,
            startTime: "11:30",
            endTime: "12:30",
            kind: "activity",
          },
          {
            title: "Flight to Phuket",
            description: null,
            address: null,
            startTime: "14:00",
            endTime: "16:00",
            kind: "transport",
          },
        ],
      },
    ],
  };

  const grounded = groundDraftActivities(draft, [museum, cafe, beach]);
  const activities = grounded.days[0].activities;
  assert.equal(activities[0].placeId, "place-museum");
  assert.equal(activities[1].placeId, "place-cafe");
  assert.equal(activities[2].placeId, "place-beach");
  assert.equal(activities[3].placeId, undefined);
});
