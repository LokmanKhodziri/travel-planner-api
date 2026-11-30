import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isValidUsername,
  normalizeUsername,
  usernameStem,
} from "../lib/username.js";
import {
  addTripMemberSchema,
  updateProfileSchema,
} from "../lib/validation.js";

test("usernames are normalized and validated", () => {
  assert.equal(normalizeUsername("  Aisyah_88 "), "aisyah_88");
  assert.equal(isValidUsername("aisyah_88"), true);
  assert.equal(isValidUsername("ab"), false);
  assert.equal(isValidUsername("Aisyah"), false);
  assert.equal(isValidUsername("has space"), false);
  assert.equal(isValidUsername("admin"), false);
});

test("username stems are URL-safe and avoid reserved names", () => {
  assert.equal(usernameStem("Aisyah R.!", "a@example.com"), "aisyah_r");
  assert.equal(usernameStem("  ", "omar.hassan@example.com"), "omar_hassan");
  assert.equal(usernameStem("Admin", "admin@example.com"), "admin_go");
  assert.equal(usernameStem("李", "li@example.com"), "traveler_go");
});

test("profile update accepts a lowercase username", () => {
  const parsed = updateProfileSchema.parse({ username: "Aisyah_88" });
  assert.equal(parsed.username, "aisyah_88");
});

test("profile update rejects invalid and reserved usernames", () => {
  assert.equal(
    updateProfileSchema.safeParse({ username: "two words" }).success,
    false,
  );
  assert.equal(
    updateProfileSchema.safeParse({ username: "admin" }).success,
    false,
  );
  assert.equal(
    updateProfileSchema.safeParse({ username: "ab" }).success,
    false,
  );
});

test("trip members can be added by email or username", () => {
  const byUsername = addTripMemberSchema.parse({
    username: "Aisyah",
    role: "VIEWER",
  });
  assert.equal(byUsername.username, "aisyah");

  const byEmail = addTripMemberSchema.parse({
    email: "Omar@Example.com",
    role: "EDITOR",
  });
  assert.equal(byEmail.email, "omar@example.com");

  assert.equal(
    addTripMemberSchema.safeParse({ role: "VIEWER" }).success,
    false,
  );
});
