import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isValidUsername,
  normalizeUsername,
  usernameStem,
} from "../lib/username.js";
import {
  addTripMemberSchema,
  createTripCommentSchema,
  markNotificationsReadSchema,
  reportUserSchema,
  updateProfileSchema,
  updateReportSchema,
  updateTripVisibilitySchema,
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

test("profile notification preferences accept booleans", () => {
  const parsed = updateProfileSchema.parse({
    notifyFollows: false,
    notifyTripShares: false,
    notifyTripInvites: true,
  });
  assert.equal(parsed.notifyFollows, false);
  assert.equal(parsed.notifyTripShares, false);
  assert.equal(parsed.notifyTripInvites, true);
  assert.equal(
    updateProfileSchema.safeParse({ notifyFollows: "no" }).success,
    false,
  );
  assert.equal(
    updateProfileSchema.parse({ notifyTripComments: false }).notifyTripComments,
    false,
  );
});

test("trip comments require a short non-empty body", () => {
  assert.deepEqual(createTripCommentSchema.parse({ body: "  Looks great  " }), {
    body: "Looks great",
  });
  assert.equal(
    createTripCommentSchema.safeParse({ body: "   " }).success,
    false,
  );
  assert.equal(
    createTripCommentSchema.safeParse({ body: "x".repeat(1001) }).success,
    false,
  );
  assert.equal(
    createTripCommentSchema.parse({ body: "Reply", parentId: "comment_1" })
      .parentId,
    "comment_1",
  );
  assert.equal(
    createTripCommentSchema.parse({ body: "Reply", parentId: "" }).parentId,
    null,
  );
});

test("profile discovery can be turned off", () => {
  assert.equal(
    updateProfileSchema.parse({ discoverable: false }).discoverable,
    false,
  );
  assert.equal(
    updateProfileSchema.parse({ discoverable: true }).discoverable,
    true,
  );
  assert.equal(
    updateProfileSchema.safeParse({ discoverable: "no" }).success,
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

test("notification read payload accepts all or a bounded list", () => {
  assert.deepEqual(markNotificationsReadSchema.parse({}), {});
  assert.deepEqual(
    markNotificationsReadSchema.parse({ ids: ["notification_1"] }),
    { ids: ["notification_1"] },
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({ ids: "notification_1" }).success,
    false,
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({
      ids: Array.from({ length: 101 }, (_, index) => `n${index}`),
    }).success,
    false,
  );
});

test("traveler reports require a known reason and bounded details", () => {
  assert.deepEqual(reportUserSchema.parse({ reason: "SPAM" }), {
    reason: "SPAM",
  });
  assert.deepEqual(
    reportUserSchema.parse({
      reason: "HARASSMENT",
      details: "  Repeated unwanted messages.  ",
    }),
    { reason: "HARASSMENT", details: "Repeated unwanted messages." },
  );
  assert.equal(
    reportUserSchema.parse({ reason: "OTHER", details: "" }).details,
    null,
  );
  assert.equal(
    reportUserSchema.safeParse({ reason: "UNKNOWN" }).success,
    false,
  );
  assert.equal(
    reportUserSchema.safeParse({
      reason: "OTHER",
      details: "x".repeat(1001),
    }).success,
    false,
  );
});

test("admin report updates only accept open or resolved", () => {
  assert.deepEqual(updateReportSchema.parse({ status: "RESOLVED" }), {
    status: "RESOLVED",
  });
  assert.equal(
    updateReportSchema.safeParse({ status: "DELETED" }).success,
    false,
  );
});

test("trip visibility only accepts private or followers", () => {
  assert.deepEqual(updateTripVisibilitySchema.parse({ visibility: "FOLLOWERS" }), {
    visibility: "FOLLOWERS",
  });
  assert.equal(
    updateTripVisibilitySchema.safeParse({ visibility: "PUBLIC" }).success,
    false,
  );
});
