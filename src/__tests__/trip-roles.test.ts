import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canEditTrip,
  canManageTrip,
  canViewTrip,
} from "../lib/trip-roles.js";

test("owners can view, edit, and manage a trip", () => {
  assert.equal(canViewTrip("OWNER"), true);
  assert.equal(canEditTrip("OWNER"), true);
  assert.equal(canManageTrip("OWNER"), true);
});

test("editors can view and edit but cannot manage", () => {
  assert.equal(canViewTrip("EDITOR"), true);
  assert.equal(canEditTrip("EDITOR"), true);
  assert.equal(canManageTrip("EDITOR"), false);
});

test("viewers can only view", () => {
  assert.equal(canViewTrip("VIEWER"), true);
  assert.equal(canEditTrip("VIEWER"), false);
  assert.equal(canManageTrip("VIEWER"), false);
});

test("a missing membership grants nothing", () => {
  assert.equal(canViewTrip(null), false);
  assert.equal(canViewTrip(undefined), false);
  assert.equal(canEditTrip(null), false);
  assert.equal(canManageTrip(null), false);
});
