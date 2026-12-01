import assert from "node:assert/strict";
import { test } from "node:test";
import {
  databaseHost,
  databaseIsolationError,
} from "../lib/database-guard.js";

const devUrl =
  "postgresql://user:pass@ep-wild-forest-a1z70rn4-pooler.example/neondb";
const prodUrl =
  "postgresql://user:pass@ep-damp-credit-a1mgdrz9-pooler.example/neondb";
const prodHost = "ep-damp-credit-a1mgdrz9-pooler.example";

test("database host is extracted without credentials", () => {
  assert.equal(databaseHost(devUrl), "ep-wild-forest-a1z70rn4.example");
  assert.equal(databaseHost("not a url"), null);
  assert.equal(databaseHost(undefined), null);
});

test("isolation guard accepts a bare production host input", () => {
  const error = databaseIsolationError({
    databaseUrl: prodUrl,
    nodeEnv: "development",
    enforce: "true",
    productionHost: "ep-damp-credit-a1mgdrz9-pooler.example",
  });
  assert.match(error ?? "", /production database host/);
});

test("isolation guard blocks a non-production service on the production host", () => {
  const error = databaseIsolationError({
    databaseUrl: prodUrl,
    nodeEnv: "development",
    enforce: "true",
    productionHost: prodHost,
  });
  assert.match(error ?? "", /production database host/);
});

test("isolation guard allows the development host and production itself", () => {
  assert.equal(
    databaseIsolationError({
      databaseUrl: devUrl,
      nodeEnv: "development",
      enforce: "true",
      productionHost: prodHost,
    }),
    null,
  );
  assert.equal(
    databaseIsolationError({
      databaseUrl: prodUrl,
      nodeEnv: "production",
      enforce: "true",
      productionHost: prodHost,
    }),
    null,
  );
  assert.equal(
    databaseIsolationError({
      databaseUrl: prodUrl,
      nodeEnv: "development",
      enforce: undefined,
      productionHost: prodHost,
    }),
    null,
  );
});
