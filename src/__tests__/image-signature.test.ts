import assert from "node:assert/strict";
import { test } from "node:test";
import { detectSupportedImageType } from "../lib/image-signature.js";

test("recognises JPEG, PNG and WebP signatures", () => {
  assert.equal(
    detectSupportedImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    "image/jpeg",
  );
  assert.equal(
    detectSupportedImageType(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    ),
    "image/png",
  );
  assert.equal(
    detectSupportedImageType(Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ", "binary")),
    "image/webp",
  );
});

test("rejects non-image bytes and other formats", () => {
  assert.equal(detectSupportedImageType(Buffer.from("not an image")), null);
  assert.equal(
    detectSupportedImageType(Buffer.from("GIF89a\u0001\u0000\u0001\u0000", "binary")),
    null,
  );
  assert.equal(detectSupportedImageType(Buffer.from([0xff, 0xd8])), null);
  assert.equal(detectSupportedImageType(Buffer.alloc(0)), null);
});
