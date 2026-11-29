export type TripRole = "OWNER" | "EDITOR" | "VIEWER";

export function canViewTrip(role?: TripRole | null): boolean {
  return role === "OWNER" || role === "EDITOR" || role === "VIEWER";
}

export function canEditTrip(role?: TripRole | null): boolean {
  return role === "OWNER" || role === "EDITOR";
}

export function canManageTrip(role?: TripRole | null): boolean {
  return role === "OWNER";
}
