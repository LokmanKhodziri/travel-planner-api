import assert from "node:assert/strict";
import { test } from "node:test";
import { screenHalalIngredients } from "../lib/halal-screen.js";

function ids(result: ReturnType<typeof screenHalalIngredients>) {
  return result.flags.map((flag) => `${flag.category}:${flag.id}`);
}

test("flags pork and pork-derived ingredients as haram", () => {
  const result = screenHalalIngredients(
    "Ingredients: sugar, cocoa butter, lard, emulsifier (E471).",
  );
  assert.equal(result.verdict, "contains_haram");
  assert.deepEqual(ids(result), [
    "haram:pork",
    "doubtful:emulsifier",
  ]);
  assert.equal(result.flags[0].term, "lard");
});

test("recognises pork in Malay, Arabic, Chinese and Turkish labels", () => {
  for (const label of [
    "Ramuan: gula, lemak babi, serbuk koko.",
    "المكونات: سكر، لحم خنزير، زيت نباتي.",
    "配料：白砂糖，猪肉，明胶。",
    "İçindekiler: domuz yağı, jelatin.",
  ]) {
    const result = screenHalalIngredients(label);
    assert.equal(result.verdict, "contains_haram", label);
    assert.ok(
      result.flags.some((flag) => flag.id === "pork" && flag.category === "haram"),
      label,
    );
  }
});

test("flags alcohol but not sugar alcohols", () => {
  const alcohol = screenHalalIngredients(
    "Ingredients: water, caramel colour, ethanol, natural flavour.",
  );
  assert.equal(alcohol.verdict, "contains_haram");
  assert.ok(ids(alcohol).includes("haram:alcohol"));

  const polyol = screenHalalIngredients(
    "Ingredients: erythritol (sugar alcohol), stevia, citric acid.",
  );
  assert.equal(polyol.verdict, "no_haram_found");
  assert.deepEqual(polyol.flags, []);

  const wineVinegar = screenHalalIngredients(
    "Ingredients: wine vinegar, water, salt.",
  );
  assert.equal(wineVinegar.verdict, "doubtful");
  assert.deepEqual(ids(wineVinegar), ["doubtful:wine-vinegar"]);
});

test("honours free-from and no-ingredient claims", () => {
  for (const label of [
    "Pork-free, alcohol-free, gelatin-free.",
    "Contains no pork and no alcohol.",
    "Ingredients: sugar, water. Free from pork and gelatin.",
    "Tanpa babi dan alkohol.",
    "بدون لحم خنزير.",
  ]) {
    const result = screenHalalIngredients(label);
    assert.equal(result.verdict, "no_haram_found", label);
    assert.deepEqual(result.flags, [], label);
  }

  const mixed = screenHalalIngredients(
    "No artificial colours, contains pork.",
  );
  assert.equal(mixed.verdict, "contains_haram");
});

test("screens gelatin by its declared source", () => {
  const unspecified = screenHalalIngredients("Ingredients: sugar, gelatin.");
  assert.equal(unspecified.verdict, "doubtful");
  assert.deepEqual(ids(unspecified), ["doubtful:gelatin"]);

  const fish = screenHalalIngredients("Ingredients: fish gelatin, sugar.");
  assert.equal(fish.verdict, "no_haram_found");

  const plant = screenHalalIngredients("Ingredients: vegetable gelatin.");
  assert.equal(plant.verdict, "no_haram_found");

  const pork = screenHalalIngredients("Ingredients: pork gelatin.");
  assert.equal(pork.verdict, "contains_haram");
  assert.deepEqual(ids(pork), ["haram:pork"]);

  const eCode = screenHalalIngredients("Ingredients: sugar, E441.");
  assert.equal(eCode.verdict, "doubtful");
  assert.ok(ids(eCode).includes("doubtful:gelatin"));

  const eCodeFish = screenHalalIngredients("Ingredients: E441 (fish).");
  assert.equal(eCodeFish.verdict, "no_haram_found");
});

test("screens emulsifiers, INS numbers and other source-dependent additives", () => {
  const result = screenHalalIngredients(
    "Ingredients: sugar, emulsifier (INS 471), E 120, E904, E920, E627, E422, E542.",
  );
  assert.equal(result.verdict, "doubtful");
  assert.deepEqual(
    [...new Set(result.flags.map((flag) => flag.id))].sort(),
    [
      "bone-phosphate",
      "carmine",
      "emulsifier",
      "flavour-enhancer",
      "glycerol",
      "l-cysteine",
      "shellac",
    ].sort(),
  );
  const emulsifier = result.flags.find((flag) => flag.id === "emulsifier");
  assert.equal(emulsifier?.term, "E471");

  const monoAndDi = screenHalalIngredients(
    "Ingredients: mono- and diglycerides.",
  );
  assert.equal(monoAndDi.flags[0]?.term, "mono- and diglycerides");

  const plant = screenHalalIngredients(
    "Ingredients: mono- and diglycerides of vegetable fatty acids.",
  );
  assert.equal(plant.verdict, "no_haram_found");

  const palm = screenHalalIngredients("Ingredients: E471 (palm oil).");
  assert.equal(palm.verdict, "no_haram_found");

  const microbial = screenHalalIngredients("Ingredients: E920 (microbial).");
  assert.equal(microbial.verdict, "no_haram_found");

  const vitamin = screenHalalIngredients("Ingredients: Vitamin E 471 IU.");
  assert.equal(vitamin.verdict, "no_haram_found");
});

test("turns may-contain warnings into doubtful flags", () => {
  const traces = screenHalalIngredients("May contain traces of pork and alcohol.");
  assert.equal(traces.verdict, "doubtful");
  assert.deepEqual(ids(traces).sort(), [
    "doubtful:alcohol",
    "doubtful:pork",
  ]);
  assert.match(traces.flags[0].reason, /May contain traces/);

  const facility = screenHalalIngredients(
    "Manufactured in a facility that also processes milk, soy and pork.",
  );
  assert.equal(facility.verdict, "doubtful");
  assert.ok(ids(facility).includes("doubtful:pork"));

  const milk = screenHalalIngredients("May contain traces of milk and nuts.");
  assert.equal(milk.verdict, "no_haram_found");
});

test("flags source-dependent ingredients only when not qualified", () => {
  const rennet = screenHalalIngredients("Ingredients: cheese, rennet.");
  assert.equal(rennet.verdict, "doubtful");
  assert.ok(ids(rennet).includes("doubtful:rennet"));

  const microbialRennet = screenHalalIngredients(
    "Ingredients: cheese (microbial rennet).",
  );
  assert.equal(microbialRennet.verdict, "no_haram_found");

  const shortening = screenHalalIngredients("Ingredients: shortening, flour.");
  assert.equal(shortening.verdict, "doubtful");
  assert.ok(ids(shortening).includes("doubtful:shortening"));

  const vegetableShortening = screenHalalIngredients(
    "Ingredients: vegetable shortening, flour.",
  );
  assert.equal(vegetableShortening.verdict, "no_haram_found");

  const enzymes = screenHalalIngredients("Ingredients: flour, enzymes.");
  assert.equal(enzymes.verdict, "doubtful");
  assert.ok(ids(enzymes).includes("doubtful:enzymes"));

  const plantEnzymes = screenHalalIngredients("Ingredients: plant enzymes.");
  assert.equal(plantEnzymes.verdict, "no_haram_found");

  const naturalFlavour = screenHalalIngredients(
    "Ingredients: sugar, natural flavouring.",
  );
  assert.equal(naturalFlavour.verdict, "doubtful");
  assert.ok(ids(naturalFlavour).includes("doubtful:natural-flavour"));
});

test("deduplicates parallel original and English translations", () => {
  const result = screenHalalIngredients([
    "Ramuan: gula, gelatin, pewarna.",
    "Ingredients: sugar, gelatin, colouring.",
  ]);
  assert.equal(result.verdict, "doubtful");
  assert.deepEqual(ids(result), ["doubtful:gelatin"]);
});

test("returns no_haram_found for benign labels and blood orange", () => {
  const result = screenHalalIngredients(
    "Ingredients: wheat flour, water, salt, yeast, olive oil. Contains: gluten. May contain traces of sesame. Blood orange juice 2%.",
  );
  assert.equal(result.verdict, "no_haram_found");
  assert.deepEqual(result.flags, []);
});

test("does not borrow a source qualifier from a neighbouring ingredient", () => {
  const gelatin = screenHalalIngredients(
    "Ingredients: vegetable oil, gelatin, sugar.",
  );
  assert.equal(gelatin.verdict, "doubtful");
  assert.ok(ids(gelatin).includes("doubtful:gelatin"));

  const emulsifier = screenHalalIngredients(
    "Ingredients: palm oil, mono- and diglycerides, salt.",
  );
  assert.equal(emulsifier.verdict, "doubtful");
  assert.ok(ids(emulsifier).includes("doubtful:emulsifier"));

  const eNumber = screenHalalIngredients(
    "Ingredients: palm oil, E471, salt.",
  );
  assert.equal(eNumber.verdict, "doubtful");
  assert.ok(ids(eNumber).includes("doubtful:emulsifier"));
});

test("recognises additive numbers written after the additive class", () => {
  const result = screenHalalIngredients(
    "Ingredients: sugar, emulsifier (471), flavour enhancer (635), salt.",
  );
  assert.equal(result.verdict, "doubtful");
  assert.ok(ids(result).includes("doubtful:emulsifier"));
  assert.ok(ids(result).includes("doubtful:flavour-enhancer"));
});

test("recognises French, Spanish, Italian and Portuguese ingredient names", () => {
  const french = screenHalalIngredients(
    "Ingrédients : sucre, gélatine, émulsifiant (471), arôme.",
  );
  assert.equal(french.verdict, "doubtful");
  assert.ok(ids(french).includes("doubtful:gelatin"));
  assert.ok(ids(french).includes("doubtful:emulsifier"));

  const frenchPork = screenHalalIngredients(
    "Ingrédients : sucre, saindoux, sel.",
  );
  assert.equal(frenchPork.verdict, "contains_haram");
  assert.ok(ids(frenchPork).includes("haram:pork"));

  const frenchAlcohol = screenHalalIngredients(
    "Ingrédients : eau, alcool, arôme.",
  );
  assert.equal(frenchAlcohol.verdict, "contains_haram");
  assert.ok(ids(frenchAlcohol).includes("haram:alcohol"));

  const spanish = screenHalalIngredients(
    "Ingredientes: azúcar, cerdo, vino, cuajo.",
  );
  assert.equal(spanish.verdict, "contains_haram");
  assert.ok(ids(spanish).includes("haram:pork"));
  assert.ok(ids(spanish).includes("haram:alcohol"));

  const italian = screenHalalIngredients(
    "Ingredienti: zucchero, maiale, birra.",
  );
  assert.equal(italian.verdict, "contains_haram");
  assert.ok(ids(italian).includes("haram:pork"));
  assert.ok(ids(italian).includes("haram:alcohol"));

  const microbialRennet = screenHalalIngredients(
    "Ingrédients : lait, présure microbienne, sel.",
  );
  assert.equal(microbialRennet.verdict, "no_haram_found");

  const rennet = screenHalalIngredients("Ingrédients : lait, présure, sel.");
  assert.equal(rennet.verdict, "doubtful");
  assert.ok(ids(rennet).includes("doubtful:rennet"));

  const frenchVinegar = screenHalalIngredients(
    "Ingrédients : vinaigre de vin, sel.",
  );
  assert.equal(frenchVinegar.verdict, "doubtful");
  assert.ok(ids(frenchVinegar).includes("doubtful:wine-vinegar"));
});
