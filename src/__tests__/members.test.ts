import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addTripMemberSchema,
  updateTripMemberSchema,
} from "../lib/validation.js";

test("member invites normalize the email and accept editor/viewer roles", () => {
  const parsed = addTripMemberSchema.parse({
    email: "  Friend@Example.com ",
    role: "VIEWER",
  });
  assert.equal(parsed.email, "friend@example.com");
  assert.equal(parsed.role, "VIEWER");
});

test("member invites reject the owner role", () => {
  assert.throws(() =>
    addTripMemberSchema.parse({ email: "friend@example.com", role: "OWNER" }),
  );
});

test("member invites reject an invalid email", () => {
  assert.throws(() =>
    addTripMemberSchema.parse({ email: "not-an-email", role: "EDITOR" }),
  );
});

test("role updates only accept editor or viewer", () => {
  assert.equal(updateTripMemberSchema.parse({ role: "EDITOR" }).role, "EDITOR");
  assert.throws(() => updateTripMemberSchema.parse({ role: "OWNER" }));
});
