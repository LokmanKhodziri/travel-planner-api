/**
 * Google is an optional fallback, not the default provider. Require an explicit
 * opt-in in production so a missing Geoapify key cannot silently start billing
 * Google Maps at production traffic volumes.
 */
export function googleFallbackAllowed() {
  if (process.env.ALLOW_GOOGLE_PLACES_FALLBACK === "true") return true;
  if (process.env.ALLOW_GOOGLE_PLACES_FALLBACK === "false") return false;
  if (process.env.NODE_ENV === "production") return false;
  // Render sets RENDER=true for both services; only the dev service declares
  // NODE_ENV=development explicitly.
  if (process.env.RENDER === "true" && process.env.NODE_ENV !== "development") {
    return false;
  }
  return true;
}
