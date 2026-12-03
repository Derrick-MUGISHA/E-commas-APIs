'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../config/db');
const {
  signAccessToken, randomToken, hashToken, generateOtp, hashOtp,
  REFRESH_TOKEN_MS, RESET_TOKEN_MS, OTP_MS, OTP_MINUTES,
} = require('../utils/jwt');
const { setAuthCookies, clearAuthCookies, REFRESH_COOKIE } = require('../utils/cookies');
const { sendPasswordResetEmail, sendVerificationCode, sendAlreadyRegistered } = require('../utils/mailer');
const { sendSuccess, sendError } = require('../utils/response');
const { uniqueSlug, assertShopNameFree } = require('../utils/shops');

const BCRYPT_ROUNDS = 12;
// Compared against when the email is unknown, so login takes the same time either way.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', BCRYPT_ROUNDS);

/** Creates a refresh token row (new family unless one is given), sets both cookies. */
const startSession = async (req, res, user, familyId = crypto.randomUUID(), db = prisma) => {
  const refreshToken = randomToken();
  const row = await db.refreshToken.create({
    data: {
      tokenHash: hashToken(refreshToken),
      familyId,
      userId: user.id,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_MS),
      userAgent: req.get('user-agent')?.slice(0, 255),
      ip: req.ip,
    },
  });
  setAuthCookies(res, signAccessToken(user), refreshToken);
  return row;
};

const OTP_MAX_ATTEMPTS = 5;       // wrong guesses allowed per code
const OTP_RESEND_COOLDOWN_MS = 60e3;
const OTP_MAX_PER_HOUR = 5;

/** Emails a fresh 6-digit code, unless one was sent very recently or the hourly cap is reached. */
const issueVerificationCode = async (user) => {
  const recent = await prisma.emailVerificationCode.findMany({
    where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3.6e6) } },
    select: { createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
  if (recent.length >= OTP_MAX_PER_HOUR) return;
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) return;

  const code = generateOtp();
  await prisma.$transaction([
    // Only the newest code is valid.
    prisma.emailVerificationCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.emailVerificationCode.create({
      data: { userId: user.id, codeHash: hashOtp(user.id, code), expiresAt: new Date(Date.now() + OTP_MS) },
    }),
  ]);
  await sendVerificationCode(user.email, code, OTP_MINUTES);
};

const revokeAllSessions = (userId, db = prisma) => db.refreshToken.updateMany({
  where: { userId, revokedAt: null },
  data: { revokedAt: new Date() },
});

const REGISTER_MESSAGE = 'Check your email for a verification code to finish creating your account.';

// POST /register — same answer whether or not the email is taken, so it can't be used to find accounts.
// No session yet: the account must be verified with the emailed code first.
const register = async (req, res, next) => {
  try {
    const { email, password, role, shopName, shopDescription } = req.body;
    const isSeller = role === 'SELLER';
    // Shop names are public, so a taken name can be reported without revealing anything about accounts.
    if (isSeller) await assertShopNameFree(prisma, shopName);
    const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS); // hashed in every branch, so timing matches

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Verified owner gets a heads-up; an unfinished sign-up gets a new code. The password is not changed.
      if (existing.emailVerified) await sendAlreadyRegistered(existing.email);
      else await issueVerificationCode(existing);
    } else {
      // Only USER or SELLER on self-registration; ADMIN is assigned by an admin.
      // A seller's shop is created together with the account (one transaction).
      const user = await prisma.user.create({
        data: {
          email,
          password: hashed,
          role: isSeller ? 'SELLER' : 'USER',
          ...(isSeller && {
            shop: {
              create: { name: shopName, slug: await uniqueSlug(prisma, shopName), description: shopDescription ?? null },
            },
          }),
        },
      });
      await issueVerificationCode(user);
    }

    return sendSuccess(res, { verificationRequired: true }, REGISTER_MESSAGE, 201);
  } catch (err) {
    next(err);
  }
};

// POST /verify-email — { email, code }. The code may be pasted with spaces or dashes.
const verifyEmail = async (req, res, next) => {
  try {
    const { email, code } = req.body;
    const fail = () => sendError(res, 'Invalid or expired code.', 400);

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerified) return fail();

    const stored = await prisma.emailVerificationCode.findFirst({
      where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: OTP_MAX_ATTEMPTS } },
      orderBy: { createdAt: 'desc' },
    });
    if (!stored) return fail();

    const expected = Buffer.from(stored.codeHash, 'hex');
    const given = Buffer.from(hashOtp(user.id, code), 'hex');
    if (!crypto.timingSafeEqual(expected, given)) {
      await prisma.emailVerificationCode.update({ where: { id: stored.id }, data: { attempts: { increment: 1 } } });
      return fail();
    }

    // Guarded so the same code can't be redeemed twice in parallel.
    const claimed = await prisma.emailVerificationCode.updateMany({
      where: { id: stored.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) return fail();

    const verified = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, emailVerifiedAt: new Date() },
    });
    await startSession(req, res, verified);
    return sendSuccess(res, { verified: true, authenticated: true }, 'Email verified. You are now logged in.');
  } catch (err) {
    next(err);
  }
};

// POST /resend-verification — { email }. Always the same answer; rate limited per account.
const resendVerification = async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (user && !user.emailVerified) await issueVerificationCode(user);
    return sendSuccess(res, { requested: true }, 'If that account needs verifying, a new code has been sent.');
  } catch (err) {
    next(err);
  }
};

// POST /login
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });
    const valid = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !valid) return sendError(res, 'Invalid credentials.', 401);

    // Only reached with the right password, so this doesn't reveal accounts to strangers.
    if (!user.emailVerified) {
      await issueVerificationCode(user);
      return res.status(403).json({
        success: false,
        message: 'Please verify your email. A verification code has been sent.',
        code: 'EMAIL_NOT_VERIFIED',
        data: { verificationRequired: true },
      });
    }

    // Tokens travel only in httpOnly cookies; the profile is available from GET /me.
    await startSession(req, res, user);
    return sendSuccess(res, { authenticated: true }, 'Login successful.');
  } catch (err) {
    next(err);
  }
};

// POST /refresh — rotates the refresh token and issues a new access token.
const refresh = async (req, res, next) => {
  try {
    const presented = req.cookies?.[REFRESH_COOKIE];
    if (!presented) return sendError(res, 'Invalid refresh token.', 401);

    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(presented) },
      include: { user: true },
    });

    const reject = (msg) => { clearAuthCookies(res); return sendError(res, msg, 401); };

    if (!stored) return reject('Invalid refresh token.');

    // A rotated token being used again means it leaked: kill the whole session family.
    if (stored.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return reject('Invalid refresh token.');
    }
    if (stored.expiresAt < new Date()) return reject('Invalid refresh token.');

    const rotated = await prisma.$transaction(async (tx) => {
      // Guarded update: if a parallel request already rotated this token, count is 0.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count === 0) throw Object.assign(new Error('race'), { authRace: true });

      const row = await startSession(req, res, stored.user, stored.familyId, tx);
      await tx.refreshToken.update({ where: { id: stored.id }, data: { replacedBy: row.id } });
      return true;
    }).catch((e) => {
      if (e.authRace) return false;
      throw e;
    });

    if (!rotated) return reject('Invalid refresh token.');
    return sendSuccess(res, { authenticated: true }, 'Token refreshed.');
  } catch (err) {
    next(err);
  }
};

// POST /logout — ends this device's session. Works even if the access token has expired.
const logout = async (req, res, next) => {
  try {
    const presented = req.cookies?.[REFRESH_COOKIE];
    if (presented) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(presented), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(res);
    return sendSuccess(res, { loggedOut: true }, 'Logged out.');
  } catch (err) {
    next(err);
  }
};

// POST /logout-all — ends every session on every device and invalidates live access tokens.
const logoutAll = async (req, res, next) => {
  try {
    await prisma.$transaction([
      prisma.user.update({ where: { id: req.user.id }, data: { tokenVersion: { increment: 1 } } }),
      revokeAllSessions(req.user.id),
    ]);
    clearAuthCookies(res);
    return sendSuccess(res, { loggedOut: true, allDevices: true }, 'Logged out from all devices.');
  } catch (err) {
    next(err);
  }
};

// POST /forgot-password — always answers the same way, so it can't be used to discover accounts.
const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });

    if (user) {
      const resetToken = randomToken();
      await prisma.$transaction([
        prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
        prisma.passwordResetToken.create({
          data: { tokenHash: hashToken(resetToken), userId: user.id, expiresAt: new Date(Date.now() + RESET_TOKEN_MS) },
        }),
      ]);
      // The token only ever leaves the server by email, never in the response.
      await sendPasswordResetEmail(user.email, resetToken);
    }

    return sendSuccess(res, { requested: true }, 'If that email is registered, a password reset link has been sent.');
  } catch (err) {
    next(err);
  }
};

// POST /reset-password
const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    const stored = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!stored || stored.usedAt || stored.expiresAt < new Date()) {
      return sendError(res, 'Reset link is invalid or has expired.', 400);
    }

    const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await prisma.$transaction([
      prisma.passwordResetToken.update({ where: { id: stored.id }, data: { usedAt: new Date() } }),
      prisma.passwordResetToken.deleteMany({ where: { userId: stored.userId, usedAt: null } }),
      prisma.user.update({
        where: { id: stored.userId },
        // The reset link was delivered to the inbox, which also proves ownership of the email.
        data: {
          password: hashed, passwordChangedAt: new Date(), tokenVersion: { increment: 1 },
          emailVerified: true, emailVerifiedAt: new Date(),
        },
      }),
      revokeAllSessions(stored.userId),
    ]);

    clearAuthCookies(res);
    return sendSuccess(res, { passwordReset: true }, 'Password has been reset. Please log in.');
  } catch (err) {
    next(err);
  }
};

// POST /change-password — signs out other devices, keeps this one signed in.
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return sendError(res, 'Current password is incorrect.', 400);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await revokeAllSessions(user.id, tx);
      return tx.user.update({
        where: { id: user.id },
        data: {
          password: await bcrypt.hash(newPassword, BCRYPT_ROUNDS),
          passwordChangedAt: new Date(),
          tokenVersion: { increment: 1 },
        },
      });
    });

    await startSession(req, res, updated);
    return sendSuccess(res, { passwordChanged: true }, 'Password changed. Other devices have been signed out.');
  } catch (err) {
    next(err);
  }
};

// GET /me
const getMe = async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true, email: true, role: true, emailVerified: true, createdAt: true, updatedAt: true,
        shop: { select: { id: true, name: true, slug: true, status: true } },
      },
    });
    return sendSuccess(res, { user }, 'Profile fetched.');
  } catch (err) {
    next(err);
  }
};

// GET /sessions — the caller's active sessions (devices).
const getSessions = async (req, res, next) => {
  try {
    const sessions = await prisma.refreshToken.findMany({
      where: { userId: req.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(res, { sessions }, 'Active sessions fetched.');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  register, verifyEmail, resendVerification, login, refresh, logout, logoutAll, forgotPassword, resetPassword, changePassword, getMe, getSessions,
};
