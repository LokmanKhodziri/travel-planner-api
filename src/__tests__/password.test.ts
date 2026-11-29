import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, verifyPassword } from "../services/password.js";

test("passwords are hashed and verified without storing the plaintext", async () => {
  const hash = await hashPassword("CorrectHorse123!");
  assert.notEqual(hash, "CorrectHorse123!");
  assert.equal(await verifyPassword("CorrectHorse123!", hash), true);
  assert.equal(await verifyPassword("WrongPassword123!", hash), false);
});

test("the same password produces different salted hashes", async () => {
  const first = await hashPassword("SamePassword123!");
  const second = await hashPassword("SamePassword123!");
  assert.notEqual(first, second);
});
