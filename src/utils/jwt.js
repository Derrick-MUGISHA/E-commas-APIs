'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be set in production.');
}
const JWT_SECRET = process.env.JWT_SECRET || 'ecomus_dev_only_secret';

// Access tokens are short-lived; the refresh token keeps the session going.
const ACCESS_TOKEN_TTL = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
const REFRESH_TOKEN_DAYS = Number(process.env.REFRESH_TOKEN_EXPIRES_DAYS) || 7;
const RESET_TOKEN_MINUTES = Number(process.env.PASSWORD_RESET_EXPIRES_MINUTES) || 30;
const OTP_MINUTES = Number(process.env.EMAIL_OTP_EXPIRES_MINUTES) || 10;

const ISSUER = 'ecomus-api';
const AUDIENCE = 'ecomus-client';

/** Signs an access JWT carrying the user's id (sub), email, role and token version. */
const signAccessToken = (user) => jwt.sign(
  { email: user.email, role: user.role, tv: user.tokenVersion ?? 0, type: 'access' },
  JWT_SECRET,
  { subject: user.id, expiresIn: ACCESS_TOKEN_TTL, issuer: ISSUER, audience: AUDIENCE, algorithm: 'HS256' },
);

const verifyAccessToken = (token) => {
  const decoded = jwt.verify(token, JWT_SECRET, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
  if (decoded.type !== 'access') throw new Error('Wrong token type.');
  return decoded;
};

/** Random opaque token for refresh / password reset. Only its hash is stored. */
const randomToken = () => crypto.randomBytes(48).toString('base64url');
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** 6-digit one-time code for email verification. */
const generateOtp = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
// Keyed hash: a 6-digit code is too small to store as a plain SHA-256 (trivially reversible).
const hashOtp = (userId, code) => crypto.createHmac('sha256', JWT_SECRET).update(`${userId}:${code}`).digest('hex');

/** Milliseconds for a jsonwebtoken-style duration ('15m', '1h', '7d' or seconds). */
const durationMs = (value) => {
  if (typeof value === 'number' || /^\d+$/.test(value)) return Number(value) * 1000;
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(String(value).trim());
  if (!m) return 15 * 60 * 1000;
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 }[m[2]];
};

module.exports = {
  signAccessToken,
  verifyAccessToken,
  randomToken,
  hashToken,
  ACCESS_TOKEN_MS: durationMs(ACCESS_TOKEN_TTL),
  REFRESH_TOKEN_MS: REFRESH_TOKEN_DAYS * 8.64e7,
  RESET_TOKEN_MS: RESET_TOKEN_MINUTES * 6e4,
  generateOtp,
  hashOtp,
  OTP_MS: OTP_MINUTES * 6e4,
  OTP_MINUTES,
};
