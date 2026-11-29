import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addTripPhotoSchema,
  updateTripPhotoSchema,
} from "../lib/validation.js";

test("trip photos accept an http(s) URL and a caption", () => {
  const parsed = addTripPhotoSchema.parse({
    url: "https://example.com/photo.jpg",
    key: "images/user-1/photo.jpg",
    caption: "Sunset at the pier",
  });
  assert.equal(parsed.url, "https://example.com/photo.jpg");
  assert.equal(parsed.caption, "Sunset at the pier");
});

test("trip photos reject non-web URLs", () => {
  assert.throws(() =>
    addTripPhotoSchema.parse({ url: "javascript:alert(1)" }),
  );
  assert.throws(() => addTripPhotoSchema.parse({ url: "ftp://example.com/a" }));
});

test("photo captions are length-limited", () => {
  assert.throws(() =>
    addTripPhotoSchema.parse({
      url: "https://example.com/photo.jpg",
      caption: "x".repeat(301),
    }),
  );
  assert.throws(() =>
    updateTripPhotoSchema.parse({ caption: "x".repeat(301) }),
  );
});
