import "dotenv/config";

function hostFrom(value) {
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

const candidates = [
  process.env.DATABASE_URL,
  process.env.DATABASE_URL_UNPOOLED,
  process.env.DIRECT_URL,
].filter(Boolean);

const raw = candidates[0];
if (!raw) {
  console.error(
    [
      "DATABASE_URL is not set.",
      "Add the pooled Neon database URL to the service environment before deploying.",
      "For the dev service, copy it from .env.dev.local in the workspace.",
    ].join(" "),
  );
  process.exit(1);
}

const hosts = candidates.map(hostFrom).filter(Boolean);
console.log(`Database host: ${hosts[0] ?? "<unparseable DATABASE_URL>"}`);

const productionHost = hostFrom(process.env.PRODUCTION_DATABASE_HOST);
if (
  process.env.ENFORCE_DATABASE_ISOLATION === "true" &&
  process.env.NODE_ENV !== "production" &&
  productionHost &&
  hosts.includes(productionHost)
) {
  console.error(
    `Refusing to build: this non-production service points at the production database host (${productionHost}). Set DATABASE_URL to the development branch.`,
  );
  process.exit(1);
}
