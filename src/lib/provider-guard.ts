/**
 * Google is an optional fallback, not the default provider. Require an explicit
 * opt-in in production so a missing Geoapify key cannot silently start billing
 * Google Maps at production traffic volumes.
 */
export function googleFallbackAllowed() {
  return (
    process.env.ALLOW_GOOGLE_PLACES_FALLBACK === "true" ||
    process.env.NODE_ENV !== "production"
  );
}
