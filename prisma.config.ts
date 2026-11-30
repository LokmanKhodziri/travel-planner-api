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
function migrationUrl(): string {
  const explicit =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DIRECT_URL?.trim();
  if (explicit) return explicit;

  return env("DATABASE_URL").replace("-pooler.", ".");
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
