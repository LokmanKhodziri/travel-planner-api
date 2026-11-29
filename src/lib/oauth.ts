export interface OAuthHandoffTokens {
  accessToken: string;
  refreshToken: string;
}

/**
 * OAuth callbacks land on the API host. When the web app is on a different
 * origin, cookies set by the API are not visible to the web server.
 *
 * Pass the session in the URL fragment instead. Fragments are not sent to
 * servers or included in Referer headers, and the web callback page exchanges
 * the tokens for HttpOnly cookies on its own origin before removing the
 * fragment with `location.replace`.
 */
export function buildOAuthRedirectUrl(
  frontendUrl: string,
  session?: OAuthHandoffTokens,
): string {
  const base = `${frontendUrl.replace(/\/+$/, "")}/auth/callback`;
  if (!session) return base;

  const fragment = new URLSearchParams({
    token: session.accessToken,
    refresh: session.refreshToken,
  });

  return `${base}#${fragment.toString()}`;
}
