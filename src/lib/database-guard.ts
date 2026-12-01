/**
 * Guard against a development/staging service being pointed at the production
 * database. Hostnames are safe to log; credentials are never logged.
 */
export function databaseHost(databaseUrl: string | undefined) {
  if (!databaseUrl) return null;
  try {
    return new URL(databaseUrl).hostname;
  } catch {
    return null;
  }
}

export function databaseIsolationError(input: {
  databaseUrl: string | undefined;
  nodeEnv: string | undefined;
  enforce: string | undefined;
  productionHost: string | undefined;
}) {
  if (input.enforce !== "true") return null;
  if (input.nodeEnv === "production") return null;

  const host = databaseHost(input.databaseUrl);
  const productionHost = input.productionHost?.trim();
  if (!host || !productionHost) return null;
  if (host !== productionHost) return null;

  return `Refusing to start: this ${input.nodeEnv ?? "unknown"} service points at the production database host (${host}). Set DATABASE_URL to the development branch.`;
}
