import { CACHE_TTL_MS, cached, fetchWithTimeout } from "../lib/ttl-cache.js";

const FX_BASE_URL =
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api";

interface FxPayload {
  date: string;
  usd?: Record<string, number>;
}

export interface ExchangeRate {
  from: string;
  to: string;
  rate: number;
  /** Date of the actual published rate (weekends use the previous business day). */
  rateDate: string;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function fetchRatesFor(dateOrLatest: string): Promise<FxPayload> {
  const version = dateOrLatest === "latest" ? "@latest" : `@${dateOrLatest}`;
  const response = await fetchWithTimeout(
    `${FX_BASE_URL}${version}/v1/currencies/usd.json`,
  );
  if (!response.ok) {
    throw new Error(`Exchange-rate service returned ${response.status}`);
  }
  return (await response.json()) as FxPayload;
}

export async function getExchangeRate(
  fromCurrency: string,
  toCurrency: string,
  requestedDate: string,
): Promise<ExchangeRate> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  const today = todayKey();
  const date = requestedDate > today ? today : requestedDate;
  const cacheKey = `fx:${from}:${to}:${date}`;

  return cached(cacheKey, CACHE_TTL_MS.fx, async () => {
    if (from === to) {
      return { from, to, rate: 1, rateDate: date };
    }

    let payload: FxPayload;
    try {
      payload = await fetchRatesFor(date);
    } catch {
      // Future dates and brand-new dates may not be published yet.
      payload = await fetchRatesFor("latest");
    }

    const rates = payload.usd;
    const fromRate = rates?.[from.toLowerCase()];
    const toRate = rates?.[to.toLowerCase()];

    if (!fromRate || !toRate) {
      throw new Error(`No exchange rate available for ${from}/${to}`);
    }

    return {
      from,
      to,
      rate: toRate / fromRate,
      rateDate: payload.date ?? date,
    };
  });
}
