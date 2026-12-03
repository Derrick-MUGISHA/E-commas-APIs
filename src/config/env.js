'use strict';

/**
 * Load environment variables and validate them.
 * Loads .env.<NODE_ENV> first (e.g. .env.production), then .env as a fallback.
 * Variables already set in the real environment always win.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..', '..');
const nodeEnv = process.env.NODE_ENV || 'development';
for (const file of [`.env.${nodeEnv}`, '.env']) {
  const full = path.join(root, file);
  if (fs.existsSync(full)) dotenv.config({ path: full, quiet: true });
}

const isProd = process.env.NODE_ENV === 'production';
const errors = [];
const warnings = [];
const placeholder = (v) => !v || /CHANGE_ME/i.test(v);

if (!process.env.DATABASE_URL) errors.push('DATABASE_URL is required (PostgreSQL connection string).');

if (isProd) {
  if (placeholder(process.env.JWT_SECRET) || process.env.JWT_SECRET.length < 32) {
    errors.push('JWT_SECRET must be set to a random string of at least 32 characters in production.');
  }
  if (!process.env.BREVO_API_KEY) warnings.push('BREVO_API_KEY is empty: verification codes and password reset emails cannot be sent.');
  if (!process.env.MAIL_FROM_EMAIL) warnings.push('MAIL_FROM_EMAIL is empty: set it to a sender verified in Brevo.');
  if (!process.env.CORS_ORIGIN) warnings.push('CORS_ORIGIN is empty: only same-origin browser requests can use the auth cookies.');
  if (process.env.CORS_ORIGIN?.trim() === '*' && (process.env.COOKIE_SAMESITE || 'lax').toLowerCase() === 'none') {
    warnings.push('CORS_ORIGIN=* with COOKIE_SAMESITE=none lets any website act as a logged-in user. List your frontend origins instead.');
  }
  if (process.env.COOKIE_SECURE === 'false') warnings.push('COOKIE_SECURE=false: auth cookies will be sent over plain HTTP.');
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    warnings.push('Cloudinary is not configured: product image uploads are disabled.');
  }
}

warnings.forEach((w) => console.warn(`[config] WARNING: ${w}`));
if (errors.length) {
  errors.forEach((e) => console.error(`[config] ERROR: ${e}`));
  console.error('[config] See .env.example / .env.production.example.');
  process.exit(1);
}

module.exports = { isProd, nodeEnv };
