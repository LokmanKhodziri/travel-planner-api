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

const baseCookie = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: secureCookies,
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
