'use strict';

const { ACCESS_TOKEN_MS, REFRESH_TOKEN_MS } = require('./jwt');

const isProd = process.env.NODE_ENV === 'production';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
// The refresh cookie is only ever sent to the auth routes, never to the rest of the API.
const REFRESH_PATH = '/api/auth/users';

// COOKIE_SECURE defaults to true in production (HTTPS only). Set COOKIE_SAMESITE=none
// when the frontend lives on a different site than the API (requires Secure).
const secure = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProd;
const sameSite = (process.env.COOKIE_SAMESITE || 'lax').toLowerCase();
const domain = process.env.COOKIE_DOMAIN || undefined;

const base = { httpOnly: true, secure: sameSite === 'none' ? true : secure, sameSite, domain };

const setAuthCookies = (res, accessToken, refreshToken) => {
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, path: '/', maxAge: ACCESS_TOKEN_MS });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, path: REFRESH_PATH, maxAge: REFRESH_TOKEN_MS });
};

const clearAuthCookies = (res) => {
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
};

module.exports = { ACCESS_COOKIE, REFRESH_COOKIE, setAuthCookies, clearAuthCookies };
