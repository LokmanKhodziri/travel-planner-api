import assert from "node:assert/strict";
import { test } from "node:test";
import { halalProductSearchQuerySchema } from "../lib/validation.js";
import {
  escapeOpenFoodFactsQuery,
  mapOpenFoodFactsProduct,
} from "../services/openfoodfacts.js";

test("maps a search hit and screens its ingredient text", () => {
  const item = mapOpenFoodFactsProduct({
    code: "1234567890123",
    product_name: "Cocoa Biscuits",
    brands: ["xx:nestle"],
    ingredients_text: "Sugar, wheat flour, lard, E471.",
    ingredients_text_en: "Sugar, wheat flour, lard, E471.",
    image_front_small_url: "https://images.openfoodfacts.org/small.jpg",
    image_front_url: "https://images.openfoodfacts.org/front.jpg",
    labels: ["en:halal", "en:vegetarian"],
    countries: ["en:malaysia"],
  });

  assert.ok(item);
  assert.equal(item.code, "1234567890123");
  assert.equal(item.name, "Cocoa Biscuits");
  assert.equal(item.brand, "Nestle");
  assert.equal(item.imageUrl, "https://images.openfoodfacts.org/small.jpg");
  assert.equal(item.imageUrlLarge, "https://images.openfoodfacts.org/front.jpg");
  assert.equal(item.ingredientsTextEnglish, null);
  assert.equal(item.verdict, "contains_haram");
  assert.deepEqual(
    item.flags.map((flag) => flag.id),
    ["pork", "emulsifier"],
  );
  assert.deepEqual(item.halalLabels, ["Halal"]);
  assert.deepEqual(item.countries, ["Malaysia"]);
});

test("maps a barcode product with brand string and halal labels", () => {
  const item = mapOpenFoodFactsProduct({
    code: "8901058823844",
    product_name: "Maggi",
    brands: "Maggi, Nestlé",
    ingredients_text: "Noodles, palm oil, flavour enhancer (635).",
    ingredients_text_en: "Noodles, palm oil, flavour enhancer (635).",
    labels_tags: ["en:halal"],
    countries_tags: ["en:germany", "en:india"],
  });

  assert.ok(item);
  assert.equal(item.brand, "Maggi, Nestlé");
  assert.equal(item.verdict, "doubtful");
  assert.ok(item.flags.some((flag) => flag.id === "flavour-enhancer"));
  assert.deepEqual(item.halalLabels, ["Halal"]);
  assert.deepEqual(item.countries, ["Germany", "India"]);
});

test("marks products without ingredients as unknown", () => {
  const item = mapOpenFoodFactsProduct({
    code: "0254118007974",
    product_name: "Halal Chicken",
    brands: ["xx:pitman-family-farms"],
    labels: ["en:halal"],
  });

  assert.ok(item);
  assert.equal(item.verdict, "unknown");
  assert.deepEqual(item.flags, []);
  assert.equal(item.ingredientsText, null);
  assert.equal(item.brand, "Pitman Family Farms");
});

test("falls back to the English product name and strips markup", () => {
  const item = mapOpenFoodFactsProduct({
    code: "42",
    product_name: "",
    product_name_en: "Oat Drink",
    ingredients_text: "<b>Oats</b> &amp; water, E471 (palm).",
  });

  assert.ok(item);
  assert.equal(item.name, "Oat Drink");
  assert.equal(item.ingredientsText, "Oats &amp; water, E471 (palm).");
  assert.equal(item.verdict, "no_haram_found");
});

test("rejects search queries shorter than two characters", () => {
  assert.equal(halalProductSearchQuerySchema.safeParse({ q: "a" }).success, false);
  assert.equal(halalProductSearchQuerySchema.safeParse({ q: "milo" }).success, true);
});

test("escapes Lucene operators in search queries", () => {
  assert.equal(escapeOpenFoodFactsQuery("Coffee: 3in1"), "Coffee\\: 3in1");
  assert.equal(escapeOpenFoodFactsQuery('milo"'), 'milo\\"');
  assert.equal(escapeOpenFoodFactsQuery("Ben & Jerry's"), "Ben \\& Jerry's");
  assert.equal(escapeOpenFoodFactsQuery("7-Eleven"), "7\\-Eleven");
  assert.equal(escapeOpenFoodFactsQuery("a/b"), "a\\/b");
});
