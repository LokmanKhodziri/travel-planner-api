/**
 * Guard against a development/staging service being pointed at the production
 * database. Hostnames are safe to log; credentials are never logged.
 */
export function normalizeDatabaseHost(value: string | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.includes("://")) {
      return new URL(trimmed).hostname.replace("-pooler.", ".");
    }
    const bare = trimmed.split("/")[0].split(":")[0];
    if (!/^[a-z0-9.-]+$/i.test(bare)) return null;
    return bare.replace("-pooler.", ".");
  } catch {
    return null;
  }
}

export function databaseHost(databaseUrl: string | undefined) {
  return normalizeDatabaseHost(databaseUrl);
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
  const productionHost = normalizeDatabaseHost(input.productionHost);
  if (!host || !productionHost) return null;
  if (host !== productionHost) return null;

  return `Refusing to start: this ${input.nodeEnv ?? "unknown"} service points at the production database host (${host}). Set DATABASE_URL to the development branch.`;
}
