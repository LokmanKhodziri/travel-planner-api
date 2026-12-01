import "dotenv/config";
import "./instrument.js";
import "./services/job-handlers.js";
import app from "./app.js";
import { startJobWorker, stopJobWorker } from "./services/jobs.js";
import {
  databaseHost,
  databaseIsolationError,
} from "./lib/database-guard.js";

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST ?? "0.0.0.0";
const NODE_ENV = process.env.NODE_ENV ?? "development";
const DB_HOST = databaseHost(process.env.DATABASE_URL);

const required = ["DATABASE_URL", "JWT_SECRET"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(
    JSON.stringify({
      level: "error",
      message: `Missing required environment variables: ${missing.join(", ")}`,
    }),
  );
  process.exit(1);
}

console.log(
  JSON.stringify({
    level: "info",
    message: "Database target",
    host: DB_HOST ?? "unparseable DATABASE_URL",
  }),
);

const isolationError = databaseIsolationError({
  databaseUrl: process.env.DATABASE_URL,
  nodeEnv: NODE_ENV,
  enforce: process.env.ENFORCE_DATABASE_ISOLATION,
  productionHost: process.env.PRODUCTION_DATABASE_HOST,
});
if (isolationError) {
  console.error(
    JSON.stringify({ level: "error", message: isolationError, host: DB_HOST }),
  );
  process.exit(1);
}

if (NODE_ENV === "production") {
  const warnings: string[] = [];
  if (!process.env.API_URL) warnings.push("API_URL is not set (OAuth callbacks).");
  if (!process.env.FRONTEND_URL) warnings.push("FRONTEND_URL is not set.");
  if (process.env.COOKIE_SECURE === "false") {
    warnings.push("COOKIE_SECURE=false in production; auth cookies will not be Secure.");
  }
  if (!process.env.COOKIE_DOMAIN) {
    warnings.push(
      "COOKIE_DOMAIN is not set; use a shared parent domain if web and API are on different subdomains.",
    );
  }
  if (!process.env.RESEND_API_KEY) {
    warnings.push("RESEND_API_KEY is not set; verification and reset emails will not be delivered.");
  }
  if (!process.env.GEOAPIFY_API_KEY) {
    warnings.push("GEOAPIFY_API_KEY is not set; map/photo features may fall back or fail.");
  }

  for (const warning of warnings) {
    console.warn(JSON.stringify({ level: "warn", message: warning }));
  }
}

const server = app.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      level: "info",
      message: "Musafir-Go API listening",
      env: NODE_ENV,
      host: HOST,
      port: PORT,
      version:
        process.env.APP_VERSION ??
        process.env.RENDER_GIT_COMMIT ??
        "dev",
    }),
  );
  startJobWorker();
});

function shutdown(signal: string) {
  console.log(JSON.stringify({ level: "info", message: "Shutting down", signal }));
  stopJobWorker();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
