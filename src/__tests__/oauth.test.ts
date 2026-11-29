import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOAuthRedirectUrl } from "../lib/oauth.js";

test("builds a plain callback URL when there is no session", () => {
  assert.equal(
    buildOAuthRedirectUrl("https://app.example.com"),
    "https://app.example.com/auth/callback",
  );
});

test("normalizes a trailing slash on the frontend URL", () => {
  assert.equal(
    buildOAuthRedirectUrl("https://app.example.com/"),
    "https://app.example.com/auth/callback",
  );
});

test("hands tokens to the web app in the fragment, not the query", () => {
  const url = buildOAuthRedirectUrl("https://app.example.com", {
    accessToken: "access.token.value",
    refreshToken: "refresh_token-value",
  });
  const [base, fragment] = url.split("#");

  assert.equal(base, "https://app.example.com/auth/callback");
  assert.ok(!base.includes("token="));

  const params = new URLSearchParams(fragment);
  assert.equal(params.get("token"), "access.token.value");
  assert.equal(params.get("refresh"), "refresh_token-value");
});
