import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateRefreshToken,
  generateSecureToken,
  hashRefreshToken,
  hashSecureToken,
} from "../services/tokens.js";

test("generates unique URL-safe secure tokens", () => {
  const first = generateSecureToken();
  const second = generateSecureToken();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]+$/);
  assert.ok(first.length >= 40);
});

test("hashes secure tokens deterministically", () => {
  const token = generateSecureToken();
  const hash = hashSecureToken(token);
  assert.equal(hash, hashSecureToken(token));
  assert.equal(hash.length, 64);
  assert.notEqual(hash, token);
});

test("keeps refresh token hashing stable", () => {
  const token = generateRefreshToken();
  assert.equal(hashRefreshToken(token), hashRefreshToken(token));
  assert.notEqual(hashRefreshToken(token), hashRefreshToken(generateRefreshToken()));
});
