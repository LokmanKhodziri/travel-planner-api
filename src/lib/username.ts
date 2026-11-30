import { prisma } from "./prisma.js";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
const USERNAME_PATTERN = /^[a-z0-9_]+$/;

/**
 * Names that would collide with product routes, look official, or invite abuse.
 * The list is intentionally small; add to it rather than allowing impersonation.
 */
export const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "api",
  "app",
  "auth",
  "dashboard",
  "globe",
  "help",
  "login",
  "logout",
  "me",
  "musafir",
  "musafirgo",
  "official",
  "people",
  "privacy",
  "profile",
  "root",
  "security",
  "settings",
  "signup",
  "support",
  "system",
  "terms",
  "traveler",
  "trips",
  "user",
  "users",
  "u",
]);

export function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

export function isValidUsername(value: string) {
  return (
    value.length >= USERNAME_MIN &&
    value.length <= USERNAME_MAX &&
    USERNAME_PATTERN.test(value) &&
    !RESERVED_USERNAMES.has(value)
  );
}

/** Turn a display name or email into a URL-friendly stem. */
export function usernameStem(name: string | null, email: string) {
  const raw = (name?.trim() || email.split("@")[0] || "traveler")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_{2,}/g, "_");

  const stem = (raw || "traveler").slice(0, 20).replace(/_+$/g, "");
  if (stem.length < USERNAME_MIN) return "traveler";
  if (RESERVED_USERNAMES.has(stem)) return `${stem}_go`.slice(0, 20);
  return stem;
}

function suffix() {
  return Math.random().toString(36).slice(2, 6);
}

export async function generateUniqueUsername(input: {
  name: string | null;
  email: string;
}) {
  const stem = usernameStem(input.name, input.email);

  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate =
      attempt === 0 ? stem : `${stem.slice(0, 24)}_${suffix()}`;

    if (!isValidUsername(candidate)) continue;

    const taken = await prisma.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }

  return `traveler_${Date.now().toString(36)}`.slice(0, USERNAME_MAX);
}

/**
 * Guarantee a public handle for an account. Called on sign-in and on the
 * profile endpoint so accounts created before usernames existed are backfilled
 * without a separate maintenance job.
 */
export async function ensureUsername(user: {
  id: string;
  name: string | null;
  email: string;
}) {
  const current = await prisma.user.findUnique({
    where: { id: user.id },
    select: { username: true },
  });
  if (current?.username) return current.username;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = await generateUniqueUsername({
      name: user.name,
      email: user.email,
    });

    try {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { username: candidate },
        select: { username: true },
      });
      return updated.username;
    } catch {
      // A concurrent request may have claimed a handle for this account.
      const retry = await prisma.user.findUnique({
        where: { id: user.id },
        select: { username: true },
      });
      if (retry?.username) return retry.username;
    }
  }

  return null;
}
