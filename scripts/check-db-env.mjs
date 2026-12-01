import "dotenv/config";

const raw =
  process.env.DATABASE_URL_UNPOOLED?.trim() ||
  process.env.DIRECT_URL?.trim() ||
  process.env.DATABASE_URL?.trim();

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

try {
  const url = new URL(raw);
  console.log(`Database host: ${url.hostname}`);
} catch {
  console.log("Database host: <unparseable DATABASE_URL>");
}
