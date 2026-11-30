import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { Strategy as FacebookStrategy } from "passport-facebook";
import { prisma } from "../lib/prisma.js";
import { normalizeEmail, roleForEmail } from "../lib/roles.js";
import { ensureUsername } from "../lib/username.js";

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "";
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? "";
const FACEBOOK_APP_ID = process.env.FACEBOOK_APP_ID ?? "";
const FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET ?? "";
const FACEBOOK_GRAPH_API_VERSION =
  process.env.FACEBOOK_GRAPH_API_VERSION ?? "v23.0";
const API_URL = process.env.API_URL ?? "http://localhost:4000";

export const googleOAuthEnabled = Boolean(
  GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET,
);
export const facebookOAuthEnabled = Boolean(
  FACEBOOK_APP_ID && FACEBOOK_APP_SECRET,
);

/**
 * Create or refresh the local account for an OAuth profile.
 * OAuth providers have already verified the email address.
 */
async function upsertOAuthUser(input: {
  email: string;
  name?: string | null;
  image?: string | null;
}) {
  const email = normalizeEmail(input.email);
  let user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    user = await prisma.user.create({
      data: {
        email,
        name: input.name ?? null,
        image: input.image ?? null,
        role: roleForEmail(email),
        emailVerified: new Date(),
      },
    });
  } else {
    if (user.role !== "ADMIN" && roleForEmail(email) === "ADMIN") {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { role: "ADMIN" },
      });
    }
    if (!user.emailVerified) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: new Date() },
      });
    }
  }

  if (!user.username) {
    await ensureUsername({
      id: user.id,
      name: user.name,
      email: user.email,
    });
  }

  return user;
}

if (googleOAuthEnabled) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        callbackURL: `${API_URL}/auth/google/callback`,
      },
      async (
        _accessToken: string,
        _refreshToken: string,
        profile: {
          displayName?: string;
          photos?: { value: string }[];
          emails?: { value: string }[];
        },
        done: (err: Error | null, user?: { id: string }) => void,
      ) => {
        try {
          const profileEmail = profile.emails?.[0]?.value;
          if (!profileEmail) return done(new Error("No email from Google"));
          const user = await upsertOAuthUser({
            email: profileEmail,
            name: profile.displayName ?? null,
            image: profile.photos?.[0]?.value ?? null,
          });
          return done(null, { id: user.id });
        } catch (e) {
          return done(e as Error);
        }
      },
    ),
  );
} else {
  console.warn(
    "Google OAuth disabled: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env",
  );
}

if (facebookOAuthEnabled) {
  passport.use(
    new FacebookStrategy(
      {
        clientID: FACEBOOK_APP_ID,
        clientSecret: FACEBOOK_APP_SECRET,
        callbackURL: `${API_URL}/auth/facebook/callback`,
        profileFields: ["id", "displayName", "name", "emails", "photos"],
        graphAPIVersion: FACEBOOK_GRAPH_API_VERSION,
      },
      async (
        _accessToken: string,
        _refreshToken: string,
        profile: {
          displayName?: string;
          name?: { givenName?: string; familyName?: string };
          photos?: { value: string }[];
          emails?: { value: string }[];
        },
        done: (err: Error | null, user?: { id: string }) => void,
      ) => {
        try {
          const profileEmail = profile.emails?.[0]?.value;
          if (!profileEmail) return done(new Error("No email from Facebook"));

          const name =
            profile.displayName ||
            [profile.name?.givenName, profile.name?.familyName]
              .filter(Boolean)
              .join(" ") ||
            null;

          const user = await upsertOAuthUser({
            email: profileEmail,
            name,
            image: profile.photos?.[0]?.value ?? null,
          });
          return done(null, { id: user.id });
        } catch (e) {
          return done(e as Error);
        }
      },
    ),
  );
} else {
  console.warn(
    "Facebook OAuth disabled: set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in .env",
  );
}
