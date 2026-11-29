import type { Response } from "express";
import {
  ACCESS_TOKEN_MINUTES,
  REFRESH_TOKEN_DAYS,
} from "../middleware/auth.js";

export const ACCESS_COOKIE = "jwt";
export const REFRESH_COOKIE = "refresh";

const isProduction = process.env.NODE_ENV === "production";
const secureCookies =
  process.env.COOKIE_SECURE === "true" ||
  (process.env.COOKIE_SECURE !== "false" && isProduction);
const cookieDomain = process.env.COOKIE_DOMAIN?.trim() || undefined;

function hostsAreSameSite(frontendUrl: string, apiUrl: string) {
  try {
    const frontendHost = new URL(frontendUrl).hostname;
    const apiHost = new URL(apiUrl).hostname;
    if (frontendHost === apiHost) return true;
    if (!cookieDomain) return false;
    const parent = cookieDomain.replace(/^\./, "");
    return frontendHost === parent || frontendHost.endsWith(`.${parent}`);
  } catch {
    return false;
  }
}

// Vercel (*.vercel.app) + Render (*.onrender.com) are cross-site.
// Lax cookies set by the API would not be stored/sent on those fetches.
const crossSite =
  !hostsAreSameSite(
    process.env.FRONTEND_URL ?? "http://localhost:3000",
    process.env.API_URL ?? "http://localhost:4000",
  );

const sameSite = crossSite ? ("none" as const) : ("lax" as const);
const secure = crossSite ? true : secureCookies;

const baseCookie = {
  httpOnly: true,
  sameSite,
  secure,
  path: "/",
  ...(cookieDomain ? { domain: cookieDomain } : {}),
};

export interface AuthSessionTokens {
  accessToken: string;
  refreshToken: string;
}

export function setAuthCookies(res: Response, session: AuthSessionTokens) {
  res.cookie(ACCESS_COOKIE, session.accessToken, {
    ...baseCookie,
    maxAge: ACCESS_TOKEN_MINUTES * 60_000,
  });
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...baseCookie,
    maxAge: REFRESH_TOKEN_DAYS * 24 * 60 * 60_000,
  });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, baseCookie);
  res.clearCookie(REFRESH_COOKIE, baseCookie);
}
