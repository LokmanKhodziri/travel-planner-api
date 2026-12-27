/**
 * Deterministic ingredient screening for the halal label scanner.
 *
 * This is a screening aid, not a fatwa or halal certification. It looks for
 * clear pork/intoxicant ingredients and for ingredients whose animal or plant
 * source is not stated on the label. Every match is reported with the label
 * text so the traveller can check the product themselves.
 */

export const HALAL_SCREEN_VERSION = 3;

export type HalalVerdict = "contains_haram" | "doubtful" | "no_haram_found";
export type HalalFlagCategory = "haram" | "doubtful";

export interface HalalFlag {
  id: string;
  category: HalalFlagCategory;
  /** Text found on the label (normalized lowercase). */
  term: string;
  reason: string;
}

export interface HalalScreenResult {
  verdict: HalalVerdict;
  flags: HalalFlag[];
}

interface ScreenRule {
  id: string;
  category: HalalFlagCategory;
  reason: string;
  pattern: RegExp;
  /** If this appears near a match, the concern is already answered. */
  safe?: RegExp;
}

const W = (source: string) =>
  `(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`;

const PLANT_CONTEXT =
  /(?:palm|vegetable|plant|soya?|rapeseed|canola|sunflower|coconut|maize|corn|olive|synthetic|microbial|fermentation)/u;

const ALCOHOL_SAFE_CONTEXT =
  /(?:sugar\s+alcohols?|polyols?|cetyl|stearyl|behenyl|cetearyl|fatty\s+alcohols?|alcohol[- ]free|non[- ]alcoholic|polyvinyl|0(?:[.,]0+)?\s*%\s*(?:abv|alcohol)|wine\s+vinegar|vinaigre\s+de\s+vin|كحول\s+(?:السكر|السكريات))/u;

const GELATIN_SAFE_CONTEXT =
  /(?:pork|pig|pigs|swine|lard|bacon|ham|babi|khinzir|خنزير|domuz|猪肉|豬肉|豚|돼지|fish|marine|agar|seaweed|carrageenan|plant|vegetable|vegan)/u;

const L_CYSTEINE_SAFE_CONTEXT =
  /(?:microbial|fermentation|vegetable|plant|synthetic|non[- ]animal)/u;

const FLAVOUR_ENHANCER_SAFE_CONTEXT =
  /(?:microbial|fermentation|yeast|plant|vegetable|tapioca|synthetic)/u;

const RULES: ScreenRule[] = [
  {
    id: "pork",
    category: "haram",
    reason: "Pork or pork-derived ingredients are not halal.",
    pattern: new RegExp(
      [
        W(
          "pork|pigs?|swine|boar|hog|lard(?:ons?)?|bacon|ham|gammon|prosciutto|jambon|jamon|porc|saindoux|cerdo|tocino|maiale|strutto|porco|banha|schwein(?:e|efleisch)?|domuz|babi|khinzir",
        ),
        "(?:猪肉|豬肉|猪油|豬油|豚肉|豚|ポーク|ラード|돼지고기|돼지)",
        "(?:خنازير|خنزير|لحم\\s+خنزير|شحم\\s+خنزير)",
      ].join("|"),
      "gu",
    ),
  },
  {
    id: "alcohol",
    category: "haram",
    reason: "Alcohol or intoxicating drink ingredients are not halal.",
    safe: ALCOHOL_SAFE_CONTEXT,
    pattern: new RegExp(
      [
        W(
          "alcohols?|alcool|alcol|ethanol|ethyl\\s+alcohol|etanol|alkohol|alkol|arak|arrack|khamr|wine|vin|vino|vinho|wein|beer|biere|bier|birra|cerveza|cerveja|rum|whisk(?:e)?y|brandy|vodka|gin|liqueur|liquor|sake|soju|bourbon|tequila|champagne|mead",
        ),
        "(?:酒精|乙醇|葡萄酒|啤酒|白酒|黄酒|料酒|米酒|日本酒|焼酎|泡盛|酒類|清酒|梅酒|ワイン|ビール|アルコール|エタノール|맥주|소주|와인|알코올|에탄올|청주)",
        "(?:كحول|كحولي|خمر|خمور|نبيذ|بيرة|بيره)",
      ].join("|"),
      "gu",
    ),
  },
  {
    id: "wine-vinegar",
    category: "doubtful",
    reason:
      "Wine vinegar: its status differs by school; verify with a recognised authority.",
    pattern: new RegExp(
      W("(?:(?:red|white|rose)\\s+)?wine\\s+vinegar|vinaigre\\s+de\\s+vin"),
      "gu",
    ),
  },
  {
    id: "blood",
    category: "haram",
    reason: "Blood or blood-derived ingredients are not halal.",
    pattern: new RegExp(
      W("animal\\s+blood|blood\\s+(?:sausage|pudding)|darah|sang|sangre|sangue"),
      "gu",
    ),
  },
  {
    id: "gelatin",
    category: "doubtful",
    reason:
      "Gelatin may be pork-, beef-, chicken- or fish-derived; the source is not confirmed.",
    safe: GELATIN_SAFE_CONTEXT,
    pattern: new RegExp(
      [
        W("gelatins?|gelatines?|gelatina"),
        "(?:جيلاتين|جلاتين|明胶|明膠|ゼラチン|젤라틴)",
      ].join("|"),
      "gu",
    ),
  },
  {
    id: "emulsifier",
    category: "doubtful",
    reason:
      "This emulsifier may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
    pattern: new RegExp(
      W(
        "mono[\\s-]*(?:and|&|et|y|e|und|dan)?[\\s-]*di[\\s-]?glycerides?|mono[\\s-]*glycerides?|di[\\s-]*glycerides?|acetylated\\s+mono[\\s-]*glycerides?|sucrose\\s+esters?\\s+of\\s+fatty\\s+acids?|polyglycerol\\s+esters?|propylene\\s+glycol\\s+esters?|sodium\\s+stearoyl\\s+lactylate|calcium\\s+stearoyl\\s+lactylate|stearyl\\s+tartrate",
      ),
      "gu",
    ),
  },
  {
    id: "glycerol",
    category: "doubtful",
    reason:
      "Glycerol/glycerin may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
    pattern: new RegExp(W("glycer(?:ol|ine|in)"), "gu"),
  },
  {
    id: "rennet",
    category: "doubtful",
    reason:
      "Rennet may be animal-derived unless labelled microbial or vegetable.",
    safe: /(?:microbial|microbien|microbiana|microbiano|microbico|vegetable|vegetal|plant|fungal|non[- ]animal|fermentation)/u,
    pattern: new RegExp(W("rennet|rennin|presure|cuajo|caglio"), "gu"),
  },
  {
    id: "shortening",
    category: "doubtful",
    reason: "Shortening may be animal fat unless labelled vegetable.",
    safe: PLANT_CONTEXT,
    pattern: new RegExp(W("shortening"), "gu"),
  },
  {
    id: "animal-fat",
    category: "doubtful",
    reason:
      "Animal fat, tallow or suet may come from non-halal slaughter; the source is not stated.",
    safe: PLANT_CONTEXT,
    pattern: new RegExp(
      W(
        "animal\\s+(?:fat|shortening|oil)|tallow|suet|dripping|lemak\\s+haiwan|minyak\\s+haiwan",
      ),
      "gu",
    ),
  },
  {
    id: "natural-flavour",
    category: "doubtful",
    reason:
      "Natural flavouring may use alcohol or animal-derived carriers; check with the brand.",
    pattern: new RegExp(
      W("natural\\s+flavou?rings?|natural\\s+flavou?rs?"),
      "gu",
    ),
  },
  {
    id: "enzymes",
    category: "doubtful",
    reason:
      "Enzymes may be animal-, plant- or microbial-derived; the source is not stated.",
    safe: /(?:microbial|fermentation|vegetable|plant|fungal|non[- ]animal|rennet)/u,
    pattern: new RegExp(W("enzymes?"), "gu"),
  },
  {
    id: "carmine",
    category: "doubtful",
    reason:
      "Carmine/cochineal is insect-derived; its acceptability differs by school.",
    pattern: new RegExp(
      W("carmines?|carminic\\s+acid|cochineal"),
      "gu",
    ),
  },
  {
    id: "shellac",
    category: "doubtful",
    reason:
      "Shellac is an insect-derived resin; its acceptability differs by school.",
    pattern: new RegExp(
      W("shellac|confectioner'?s\\s+glaze|confectioners\\s+glaze"),
      "gu",
    ),
  },
  {
    id: "l-cysteine",
    category: "doubtful",
    reason:
      "L-cysteine may be animal-, human hair- or microbial-derived; the source is not stated.",
    safe: L_CYSTEINE_SAFE_CONTEXT,
    pattern: new RegExp(
      W("l[- ]?cysteine(?:\\s+hcl|\\s+hydrochloride)?"),
      "gu",
    ),
  },
  {
    id: "bone-phosphate",
    category: "doubtful",
    reason: "Bone phosphate is animal-bone-derived.",
    pattern: new RegExp(
      W("bone\\s+phosphate|edible\\s+bone\\s+phosphate"),
      "gu",
    ),
  },
];

const E_RULES: Record<
  string,
  {
    id: string;
    category: HalalFlagCategory;
    reason: string;
    safe?: RegExp;
  }
> = {};

for (const code of [
  "470",
  "470a",
  "470b",
  "471",
  "472",
  "472a",
  "472b",
  "472c",
  "472d",
  "472e",
  "472f",
  "473",
  "474",
  "475",
  "476",
  "477",
  "481",
  "482",
  "483",
]) {
  E_RULES[code] = {
    id: "emulsifier",
    category: "doubtful",
    reason:
      "This emulsifier may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
  };
}

Object.assign(E_RULES, {
  "120": {
    id: "carmine",
    category: "doubtful",
    reason:
      "Carmine/cochineal is insect-derived; its acceptability differs by school.",
  },
  "422": {
    id: "glycerol",
    category: "doubtful",
    reason:
      "Glycerol/glycerin may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
  },
  "428": {
    id: "gelatin",
    category: "doubtful",
    reason:
      "Gelatin may be pork-, beef-, chicken- or fish-derived; the source is not confirmed.",
    safe: GELATIN_SAFE_CONTEXT,
  },
  "441": {
    id: "gelatin",
    category: "doubtful",
    reason:
      "Gelatin may be pork-, beef-, chicken- or fish-derived; the source is not confirmed.",
    safe: GELATIN_SAFE_CONTEXT,
  },
  "542": {
    id: "bone-phosphate",
    category: "doubtful",
    reason: "Bone phosphate is animal-bone-derived.",
  },
  "570": {
    id: "fatty-acids",
    category: "doubtful",
    reason:
      "Fatty acids (E570) may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
  },
  "572": {
    id: "fatty-acids",
    category: "doubtful",
    reason:
      "Magnesium stearate (E572) may be animal- or plant-derived; the source is not stated.",
    safe: PLANT_CONTEXT,
  },
  "627": {
    id: "flavour-enhancer",
    category: "doubtful",
    reason:
      "Flavour enhancer E627 may be animal-, plant- or microbial-derived; the source is not stated.",
    safe: FLAVOUR_ENHANCER_SAFE_CONTEXT,
  },
  "631": {
    id: "flavour-enhancer",
    category: "doubtful",
    reason:
      "Flavour enhancer E631 may be animal-, plant- or microbial-derived; the source is not stated.",
    safe: FLAVOUR_ENHANCER_SAFE_CONTEXT,
  },
  "635": {
    id: "flavour-enhancer",
    category: "doubtful",
    reason:
      "Flavour enhancer E635 may be animal-, plant- or microbial-derived; the source is not stated.",
    safe: FLAVOUR_ENHANCER_SAFE_CONTEXT,
  },
  "904": {
    id: "shellac",
    category: "doubtful",
    reason:
      "Shellac is an insect-derived resin; its acceptability differs by school.",
  },
  "920": {
    id: "l-cysteine",
    category: "doubtful",
    reason:
      "L-cysteine may be animal-, human hair- or microbial-derived; the source is not stated.",
    safe: L_CYSTEINE_SAFE_CONTEXT,
  },
  "921": {
    id: "l-cysteine",
    category: "doubtful",
    reason:
      "L-cysteine may be animal-, human hair- or microbial-derived; the source is not stated.",
    safe: L_CYSTEINE_SAFE_CONTEXT,
  },
});

const NEGATION_BEFORE =
  /(?:(?:\b(?:no|without|free[-\s]from|free[-\s]of|does\s+not\s+contain|doesn't\s+contain|doesnt\s+contain|contains\s+no|not\s+containing|non|tanpa|bebas(?:\s+dari|\s+daripada)?|tidak\s+mengandungi?|tidak\s+mengandung)\b)|(?:بدون|خال\s+من|لا\s+يحتوي(?:\s+على)?))[\s:()-]*(?:(?:artificial|added|any|all|detectable|measurable|traces?\s+of|trace\s+amounts?\s+of|bahan|kandungan|لحم)\s+){0,2}$/u;

const ARABIC_NEGATION_BEFORE =
  /(?:بدون|خال\s+من|لا\s+يحتوي(?:\s+على)?)[^،.;]{0,32}$/u;

const NEGATION_AFTER = /^[\s-]*(?:free|gratis|less)\b/u;

const NEGATION_SEGMENT_START =
  /^(?:no\b|without\b|free[-\s]from\b|free[-\s]of\b|does\s+not\s+contain\b|doesn't\s+contain\b|doesnt\s+contain\b|contains\s+no\b|not\s+containing\b|tanpa\b|bebas\b|tidak\s+mengandungi?\b|بدون|خال\s+من|لا\s+يحتوي)/u;

const MAY_CONTAIN_BEFORE =
  /(?:may\s+contain|can\s+contain|possibly\s+contains?|traces?\s+of|manufactured\s+in\s+a\s+(?:facility|factory|plant)[^.;]{0,70}|mungkin\s+mengandungi|boleh\s+mengandungi|قد\s+يحتوي(?:\s+على)?|يحتوي\s+على\s+آثار)[^.;]{0,80}$/u;

function normalizeText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u064b-\u065f\u0670]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/[\u06cc]/g, "\u064a")
    .replace(/\u0131/g, "i")
    .replace(/[’`´]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The label text belonging to the same ingredient clause as a match. Commas
 * separate ingredients, so "vegetable oil, gelatin" must not treat gelatin as
 * vegetable-derived, while "gelatin (fish)" and "vegetable gelatin" do.
 */
function tightContext(text: string, start: number, end: number) {
  const hardBreak = ".,;:•";
  let leftStop = start;
  while (leftStop > Math.max(0, start - 48)) {
    const ch = text[leftStop - 1] ?? "";
    if (hardBreak.includes(ch)) break;
    leftStop -= 1;
  }

  let right = end;
  let depth = 0;
  while (right < text.length && right - end <= 90) {
    const ch = text[right] ?? "";
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && hardBreak.includes(ch)) break;
    right += 1;
  }
  return text.slice(leftStop, right);
}

function isNegated(before: string, after: string) {
  if (
    NEGATION_BEFORE.test(before) ||
    ARABIC_NEGATION_BEFORE.test(before) ||
    NEGATION_AFTER.test(after)
  ) {
    return true;
  }
  const segmentStart =
    Math.max(
      before.lastIndexOf("."),
      before.lastIndexOf(","),
      before.lastIndexOf(";"),
      before.lastIndexOf(":"),
      before.lastIndexOf("،"),
      before.lastIndexOf("•"),
    ) + 1;
  const segment = before.slice(segmentStart).trimStart();
  return segment.length <= 70 && NEGATION_SEGMENT_START.test(segment);
}

function mergeFlag(
  flags: Map<string, HalalFlag>,
  next: HalalFlag,
) {
  const existing = flags.get(next.id);
  if (!existing) {
    flags.set(next.id, next);
    return;
  }
  if (existing.category === "doubtful" && next.category === "haram") {
    flags.set(next.id, next);
  }
}

function scanRule(
  text: string,
  rule: ScreenRule,
  flags: Map<string, HalalFlag>,
) {
  const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
  for (const match of text.matchAll(regex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = text.slice(Math.max(0, start - 120), start);
    const after = text.slice(end, Math.min(text.length, end + 28));
    const context = tightContext(text, start, end);

    if (isNegated(before, after)) continue;
    if (rule.safe?.test(context)) continue;

    const mayContain = MAY_CONTAIN_BEFORE.test(before);
    mergeFlag(flags, {
      id: rule.id,
      category:
        mayContain && rule.category === "haram" ? "doubtful" : rule.category,
      term: match[0].trim(),
      reason: mayContain
        ? `May contain traces — ${rule.reason}`
        : rule.reason,
    });
  }
}

function applyECodeMatch(
  text: string,
  match: RegExpMatchArray,
  flags: Map<string, HalalFlag>,
) {
  const start = match.index ?? 0;
  const end = start + match[0].length;
  const before = text.slice(Math.max(0, start - 120), start);
  const after = text.slice(end, Math.min(text.length, end + 28));
  const context = tightContext(text, start, end);
  if (/vitamin\s+$/.test(before)) return;

  const code = match[1].toLowerCase();
  const rule = E_RULES[code];
  if (!rule) return;
  if (isNegated(before, after)) return;
  if (rule.safe?.test(context)) return;

  const mayContain = MAY_CONTAIN_BEFORE.test(before);
  mergeFlag(flags, {
    id: rule.id,
    category:
      mayContain && rule.category === "haram" ? "doubtful" : rule.category,
    term: `E${code.toUpperCase()}`,
    reason: mayContain
      ? `May contain traces — ${rule.reason}`
      : rule.reason,
  });
}

function scanENumbers(text: string, flags: Map<string, HalalFlag>) {
  const prefixed =
    /(?<![\p{L}\p{N}])(?:e|ins)[\s-]?(\d{3}[a-f]?)(?![\p{N}])/gu;
  for (const match of text.matchAll(prefixed)) {
    applyECodeMatch(text, match, flags);
  }

  // Labels in Malaysia/EU often print the number only after the additive class:
  // "Emulsifier (471)", "Flavour enhancer (635)".
  const additiveClass =
    /(?<![\p{L}\p{N}])(?:emulsifiers?|emulsifiants?|emulsionantes?|emulgatoren?|stabilizers?|stabilisers?|stabilisants?|estabilizantes?|stabilisatoren?|thickeners?|epaississants?|espesantes?|gelling agents?|gelifiants?|humectants?|flavour enhancers?|flavor enhancers?|exhausteurs?\s+de\s+gout|potenciadores?\s+del\s+sabor|geschmacksverstarker|anti-caking agents?|antiagglomerants?|glazing agents?|agents?\s+de\s+glacage|firming agents?|affermissants?)\s*[:(]?\s*(?:e|ins)?\s*(\d{3}[a-f]?)(?![\p{N}])/gu;
  for (const match of text.matchAll(additiveClass)) {
    applyECodeMatch(text, match, flags);
  }
}

/**
 * Screen an ingredient label, or several parallel readings of the same label
 * (for example the original text and its faithful English translation).
 */
export function screenHalalIngredients(
  input: string | string[],
): HalalScreenResult {
  const texts = (Array.isArray(input) ? input : [input])
    .map(normalizeText)
    .filter(Boolean);
  const flags = new Map<string, HalalFlag>();

  for (const text of texts) {
    for (const rule of RULES) {
      scanRule(text, rule, flags);
    }
    scanENumbers(text, flags);
  }

  const list = [...flags.values()].sort((left, right) => {
    if (left.category === right.category) return 0;
    return left.category === "haram" ? -1 : 1;
  });
  const hasHaram = list.some((flag) => flag.category === "haram");

  return {
    verdict: hasHaram
      ? "contains_haram"
      : list.length > 0
        ? "doubtful"
        : "no_haram_found",
    flags: list,
  };
}
