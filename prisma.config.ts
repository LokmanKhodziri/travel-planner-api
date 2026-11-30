import "dotenv/config";
import { defineConfig, env } from "prisma/config";

/**
 * Prisma Migrate needs a direct (non-pooled) connection. Neon's pooled host
 * contains "-pooler"; schema operations through PgBouncer can leave the
 * advisory lock held and make the next deploy time out with P1002.
 *
 * The app keeps using DATABASE_URL (pooled) at runtime. Only the CLI uses this
 * URL.
 */
const GENERATE_ONLY_PLACEHOLDER =
  "postgresql://placeholder:placeholder@localhost:5432/placeholder";

function migrationUrl(): string {
  const explicit =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DIRECT_URL?.trim();
  if (explicit) return explicit;

  const pooled = process.env.DATABASE_URL?.trim();
  if (!pooled) {
    // `prisma generate` does not connect to a database. Migrations and the app
    // are guarded by scripts/check-db-env.mjs and src/index.ts instead.
    return GENERATE_ONLY_PLACEHOLDER;
  }

  return pooled.replace("-pooler.", ".");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: migrationUrl(),
  },
});
