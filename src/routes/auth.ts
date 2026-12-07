import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import passport from "passport";
import {
  getRefreshTokenFromRequest,
  getRefreshExpiration,
  requireAuth,
  signToken,
  ACCESS_TOKEN_MINUTES,
} from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { roleForEmail } from "../lib/roles.js";
import {
  facebookOAuthEnabled,
  googleOAuthEnabled,
} from "../config/passport.js";
import { hashPassword, verifyPassword } from "../services/password.js";
import {
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  generateRefreshToken,
  generateSecureToken,
  hashRefreshToken,
  hashSecureToken,
} from "../services/tokens.js";
import {
  emailConfigured,
  passwordResetUrl,
  sendPasswordResetEmail,
  sendVerificationEmail,
  verificationUrl,
} from "../services/email.js";
import { clearAuthCookies, setAuthCookies } from "../lib/auth-cookies.js";
import { buildOAuthRedirectUrl } from "../lib/oauth.js";
import { ensureUsername } from "../lib/username.js";
import {
  forgotPasswordSchema,
  loginSchema,
  parseBody,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from "../lib/validation.js";
import {
  authAttemptLimit,
  authRefreshLimit,
} from "../middleware/rate-limit.js";

const router = Router();
const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:3000";
const REFRESH_REUSE_GRACE_MS = 30_000;

// Auth responses can contain tokens; never let a proxy or browser cache them.
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function requireProvider(enabled: boolean, provider: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!enabled) {
      res.status(503).json({
        error: `${provider} OAuth is not configured. Add client ID and secret to the API .env file.`,
      });
      return;
    }
    next();
  };
}

interface AuthSession {
  accessToken: string;
  refreshToken: string;
}

async function createAuthSession(userId: string): Promise<AuthSession> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { tokenVersion: true },
  });
  const accessToken = signToken(userId, user?.tokenVersion ?? 0);
  const refreshToken = generateRefreshToken();
  await prisma.session.create({
    data: {
      refreshTokenHash: hashRefreshToken(refreshToken),
      userId,
      expires: getRefreshExpiration(),
    },
  });
  return { accessToken, refreshToken };
}

function authResponse(session: AuthSession, user: unknown) {
  return {
    token: session.accessToken,
    refreshToken: session.refreshToken,
    expiresIn: ACCESS_TOKEN_MINUTES * 60,
    user,
  };
}

function isDevelopment() {
  return process.env.NODE_ENV !== "production";
}

async function issueEmailVerification(user: {
  id: string;
  email: string;
  name: string | null;
}) {
  const token = generateSecureToken();
  const url = verificationUrl(token);

  await prisma.emailVerificationToken.deleteMany({
    where: { userId: user.id },
  });
  await prisma.emailVerificationToken.create({
    data: {
      tokenHash: hashSecureToken(token),
      userId: user.id,
      expires: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    },
  });

  const delivered = await sendVerificationEmail({
    to: user.email,
    name: user.name,
    url,
  });
  return { url, delivered };
}

function oauthRedirectUrl(session?: AuthSession): string {
  return buildOAuthRedirectUrl(FRONTEND_URL, session);
}

// Serialize user for session (used by Passport in OAuth flow only; we use JWT after)
passport.serializeUser(
  (user: { id: string }, done: (err: unknown, id?: string) => void) =>
    done(null, user.id),
);
passport.deserializeUser(async (id: string, done: (err: unknown, user?: unknown) => void) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user ?? undefined);
  } catch (e) {
    done(e);
  }
});

// Email/password sign-up
router.post("/signup", authAttemptLimit, async (req: Request, res: Response) => {
  try {
    const body = parseBody(signupSchema, req, res);
    if (!body) return;

    const email = body.email.toLowerCase();
    const password = body.password;
    const name = body.name?.trim() || null;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }

    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash: await hashPassword(password),
        role: roleForEmail(email),
      },
      select: { id: true, email: true, name: true, image: true, role: true },
    });

    let devVerificationUrl: string | undefined;
    let verificationSent = false;
    try {
      const result = await issueEmailVerification({
        id: user.id,
        email: user.email,
        name: user.name,
      });
      verificationSent = result.delivered;
      if (isDevelopment()) devVerificationUrl = result.url;
    } catch (emailError) {
      console.error("Failed to send verification email:", emailError);
    }

    const session = await createAuthSession(user.id);
    setAuthCookies(res, session);
    const username = await ensureUsername({
      id: user.id,
      name: user.name,
      email: user.email,
    });
    res.status(201).json({
      ...authResponse(session, { ...user, username }),
      emailVerificationSent: verificationSent,
      emailDeliveryConfigured: emailConfigured,
      ...(devVerificationUrl ? { devVerificationUrl } : {}),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to create account" });
  }
});

// Email/password sign-in
router.post("/login", authAttemptLimit, async (req: Request, res: Response) => {
  try {
    const body = parseBody(loginSchema, req, res);
    if (!body) return;

    const email = body.email.toLowerCase();
    const password = body.password;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user?.passwordHash) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const validPassword = await verifyPassword(password, user.passwordHash);
    if (!validPassword) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const session = await createAuthSession(user.id);
    setAuthCookies(res, session);
    const username =
      user.username ??
      (await ensureUsername({
        id: user.id,
        name: user.name,
        email: user.email,
      }));
    res.json(
      authResponse(session, {
        id: user.id,
        email: user.email,
        name: user.name,
        username,
        image: user.image,
        role: user.role,
        emailVerified: user.emailVerified?.toISOString() ?? null,
      }),
    );
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to sign in" });
  }
});

// Finish an OAuth login by creating a session and handing it to the web app.
// The API may be on a different origin, so the tokens also travel in the URL
// fragment for the web callback to exchange for same-origin cookies.
async function finishOAuthCallback(
  req: Request & { user?: { id: string } },
  res: Response,
) {
  if (!req.user?.id) {
    res.redirect(`${FRONTEND_URL}/login?error=no-user`);
    return;
  }
  try {
    const session = await createAuthSession(req.user.id);
    setAuthCookies(res, session);
    res.redirect(oauthRedirectUrl(session));
  } catch (e) {
    console.error("OAuth callback failed:", e);
    res.redirect(`${FRONTEND_URL}/login?error=session`);
  }
}

// Google OAuth
router.get(
  "/google",
  requireProvider(googleOAuthEnabled, "Google"),
  passport.authenticate("google", { scope: ["profile", "email"] }),
);

router.get(
  "/google/callback",
  passport.authenticate("google", {
    session: false,
    failureRedirect: `${FRONTEND_URL}/login?error=google`,
  }),
  finishOAuthCallback,
);

// Facebook OAuth
router.get(
  "/facebook",
  requireProvider(facebookOAuthEnabled, "Facebook"),
  passport.authenticate("facebook", { scope: ["email", "public_profile"] }),
);

router.get(
  "/facebook/callback",
  passport.authenticate("facebook", {
    session: false,
    failureRedirect: `${FRONTEND_URL}/login?error=facebook`,
  }),
  finishOAuthCallback,
);

// Rotate refresh token and issue a new access JWT
router.post("/refresh", authRefreshLimit, async (req: Request, res: Response) => {
  try {
    const refreshToken = getRefreshTokenFromRequest(req);
    if (!refreshToken) {
      res.status(401).json({ error: "Refresh token required" });
      return;
    }

    const existing = await prisma.session.findUnique({
      where: { refreshTokenHash: hashRefreshToken(refreshToken) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            username: true,
            image: true,
            role: true,
          },
        },
      },
    });

    if (!existing || existing.expires <= new Date() || !existing.user) {
      if (existing) {
        await prisma.session
          .delete({ where: { id: existing.id } })
          .catch(() => undefined);
      }
      res.status(401).json({ error: "Invalid or expired refresh token" });
      return;
    }

    const nextSession = await createAuthSession(existing.user.id);

    // Rotate, but keep the previous token usable for a short grace period.
    // Parallel refreshes (web middleware + API client, multiple tabs) would
    // otherwise delete each other's token and log the user out at random.
    await prisma.session
      .update({
        where: { id: existing.id },
        data: { expires: new Date(Date.now() + REFRESH_REUSE_GRACE_MS) },
      })
      .catch(() => undefined);

    // Opportunistic cleanup of this user's expired sessions.
    await prisma.session
      .deleteMany({
        where: { userId: existing.user.id, expires: { lt: new Date() } },
      })
      .catch(() => undefined);

    setAuthCookies(res, nextSession);
    res.json(authResponse(nextSession, existing.user));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to refresh session" });
  }
});

// Logout (revoke this device's refresh session)
router.post("/logout", async (req: Request, res) => {
  const refreshToken = getRefreshTokenFromRequest(req);
  if (refreshToken) {
    await prisma.session.deleteMany({
      where: { refreshTokenHash: hashRefreshToken(refreshToken) },
    });
  }

  clearAuthCookies(res);
  res.status(200).json({ ok: true });
});

// Verify an email address from a link token
router.post("/verify-email", authAttemptLimit, async (req: Request, res) => {
  try {
    const body = parseBody(verifyEmailSchema, req, res);
    if (!body) return;

    const record = await prisma.emailVerificationToken.findUnique({
      where: { tokenHash: hashSecureToken(body.token) },
      select: {
        id: true,
        userId: true,
        expires: true,
        user: { select: { email: true } },
      },
    });

    if (!record) {
      res.status(400).json({
        error: "This verification link is invalid or has already been used.",
      });
      return;
    }

    if (record.expires <= new Date()) {
      await prisma.emailVerificationToken
        .delete({ where: { id: record.id } })
        .catch(() => undefined);
      res.status(400).json({
        error: "This verification link has expired. Request a new one.",
      });
      return;
    }

    await prisma.user.update({
      where: { id: record.userId },
      data: { emailVerified: new Date() },
    });
    await prisma.emailVerificationToken.deleteMany({
      where: { userId: record.userId },
    });

    res.json({ verified: true, email: record.user.email });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to verify email" });
  }
});

// Resend the verification email for the signed-in account
router.post(
  "/resend-verification",
  requireAuth,
  authAttemptLimit,
  async (req: Request & { user?: { id: string } }, res) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: {
          id: true,
          email: true,
          name: true,
          emailVerified: true,
          passwordHash: true,
        },
      });

      if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
      }
      if (user.emailVerified) {
        res.json({ alreadyVerified: true });
        return;
      }
      if (!user.passwordHash) {
        res.status(400).json({
          error:
            "This account signs in with a social provider and is already verified.",
        });
        return;
      }

      const result = await issueEmailVerification({
        id: user.id,
        email: user.email,
        name: user.name,
      });

      res.json({
        sent: result.delivered,
        deliveryConfigured: emailConfigured,
        ...(isDevelopment() ? { devVerificationUrl: result.url } : {}),
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to send verification email" });
    }
  },
);

// Request a password reset. Always returns success to avoid account discovery.
router.post("/forgot-password", authAttemptLimit, async (req: Request, res) => {
  try {
    const body = parseBody(forgotPasswordSchema, req, res);
    if (!body) return;

    const email = body.email.toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, passwordHash: true },
    });

    let devResetUrl: string | undefined;
    if (user?.passwordHash) {
      const token = generateSecureToken();
      await prisma.passwordResetToken.deleteMany({
        where: { userId: user.id },
      });
      await prisma.passwordResetToken.create({
        data: {
          tokenHash: hashSecureToken(token),
          userId: user.id,
          expires: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
      });

      const url = passwordResetUrl(token);
      await sendPasswordResetEmail({
        to: user.email,
        name: user.name,
        url,
      });
      if (isDevelopment()) devResetUrl = url;
    }

    res.json({
      ok: true,
      deliveryConfigured: emailConfigured,
      ...(devResetUrl ? { devResetUrl } : {}),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to request a password reset" });
  }
});

// Complete a password reset and revoke every existing session.
router.post("/reset-password", authAttemptLimit, async (req: Request, res) => {
  try {
    const body = parseBody(resetPasswordSchema, req, res);
    if (!body) return;

    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashSecureToken(body.token) },
      select: { id: true, userId: true, expires: true },
    });

    if (!record) {
      res.status(400).json({
        error: "This reset link is invalid or has already been used.",
      });
      return;
    }

    if (record.expires <= new Date()) {
      await prisma.passwordResetToken
        .delete({ where: { id: record.id } })
        .catch(() => undefined);
      res.status(400).json({
        error: "This reset link has expired. Request a new one.",
      });
      return;
    }

    const passwordHash = await hashPassword(body.password);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      }),
      prisma.passwordResetToken.deleteMany({
        where: { userId: record.userId },
      }),
      prisma.session.deleteMany({ where: { userId: record.userId } }),
    ]);

    clearAuthCookies(res);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to reset password" });
  }
});

// Public: which social providers are configured. Used to avoid dead buttons.
router.get("/providers", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    google: googleOAuthEnabled,
    facebook: facebookOAuthEnabled,
  });
});

// Dev helper: exact OAuth callback URLs to register in Google/Facebook consoles
router.get("/setup", (_, res) => {
  const apiUrl = process.env.API_URL ?? "http://localhost:4000";
  res.json({
    apiUrl,
    frontendUrl: FRONTEND_URL,
    google: {
      enabled: googleOAuthEnabled,
      registerRedirectUri: `${apiUrl}/auth/google/callback`,
      startLoginUrl: `${apiUrl}/auth/google`,
    },
    facebook: {
      enabled: facebookOAuthEnabled,
      registerCallbackUrl: `${apiUrl}/auth/facebook/callback`,
      startLoginUrl: `${apiUrl}/auth/facebook`,
    },
    note: "Register the redirect/callback URLs exactly as shown (no trailing slash). Restart API after changing .env.",
  });
});

export default router;
