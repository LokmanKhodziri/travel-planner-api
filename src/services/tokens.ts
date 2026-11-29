import { createHash, randomBytes } from "node:crypto";

export function generateRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Single-use tokens for email verification and password reset. */
export function generateSecureToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSecureToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
