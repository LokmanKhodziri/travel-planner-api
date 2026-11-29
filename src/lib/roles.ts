export type AppRole = "USER" | "ADMIN";

const ADMIN_EMAILS = new Set(
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Admin bootstrap is opt-in: an empty ADMIN_EMAILS means no automatic admins. */
export function roleForEmail(email: string): AppRole {
  return ADMIN_EMAILS.has(normalizeEmail(email)) ? "ADMIN" : "USER";
}
