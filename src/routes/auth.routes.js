'use strict';

const express = require('express');
const {
  register, verifyEmail, resendVerification, login, refresh, logout, logoutAll, forgotPassword, resetPassword, changePassword, getMe, getSessions,
} = require('../controller/Auth.controller');
const { authenticate } = require('../middleware/Auth.middleware');
const { validateSchema } = require('../middleware/Zod.middleware');
const {
  registerSchema, loginSchema, forgotPasswordSchema, verifyEmailSchema, resendVerificationSchema, resetPasswordSchema, changePasswordSchema,
} = require('../validations/schemas');

const router = express.Router();

/**
 * @swagger
 * /api/auth/users/register:
 *   post:
 *     tags: [Auth]
 *     summary: Register a new account
 *     description: |
 *       Customers register with just `email` and `password` (no shop needed).
 *       To sell, send `role: SELLER` with a `shopName`: the shop is created with the account.
 *       Customers can also open a shop later with `POST /api/shops`. ADMIN is only assigned by an admin.
 *       Emails a 6-digit verification code; no session is started until `POST /verify-email`.
 *       The answer is identical whether or not the email is already registered.
 *       Response `data`: `{ "verificationRequired": true }`.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/RegisterRequest' }
 *           examples:
 *             customer:
 *               summary: Customer (no shop)
 *               value: { email: "jane@example.com", password: "secret123" }
 *             seller:
 *               summary: Seller with a shop
 *               value: { email: "shop@example.com", password: "secret123", role: "SELLER", shopName: "Kigali Crafts", shopDescription: "Hand-made baskets" }
 *     responses:
 *       201: { description: Verification code sent }
 *       422: { description: Validation error }
 */
router.post('/register', validateSchema(registerSchema), register);

/**
 * @swagger
 * /api/auth/users/verify-email:
 *   post:
 *     tags: [Auth]
 *     summary: Verify the email with the 6-digit code (and sign in)
 *     description: |
 *       The code may be pasted as-is: spaces, dashes and line breaks are ignored.
 *       Codes expire after 10 minutes and allow 5 wrong attempts. On success the auth cookies are set.
 *       Response `data`: `{ "verified": true, "authenticated": true }`.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, code]
 *             properties:
 *               email: { type: string, format: email }
 *               code: { type: string, example: '123456' }
 *     responses:
 *       200: { description: Verified, auth cookies set }
 *       400: { description: Invalid or expired code }
 *       422: { description: Validation error }
 */
router.post('/verify-email', validateSchema(verifyEmailSchema), verifyEmail);

/**
 * @swagger
 * /api/auth/users/resend-verification:
 *   post:
 *     tags: [Auth]
 *     summary: Send a new verification code
 *     description: |
 *       Always the same answer. At most one code per minute and 5 per hour per account; a new code replaces the old one.
 *       Response `data`: `{ "requested": true }`.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email }
 *     responses:
 *       200: { description: Requested }
 */
router.post('/resend-verification', validateSchema(resendVerificationSchema), resendVerification);

/**
 * @swagger
 * /api/auth/users/login:
 *   post:
 *     tags: [Auth]
 *     summary: Login
 *     description: |
 *       Sets the `access_token` and `refresh_token` httpOnly cookies. Response `data`: `{ "authenticated": true }`; fetch the profile with `GET /me`.
 *       An unverified account gets 403 with `code: EMAIL_NOT_VERIFIED`, `data: { "verificationRequired": true }`, and a new code is emailed.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/LoginRequest' }
 *     responses:
 *       200:
 *         description: Login successful, auth cookies set
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/MessageResponse' }
 *       401: { description: Invalid credentials }
 *       403: { description: Email not verified (new code emailed) }
 */
router.post('/login', validateSchema(loginSchema), login);

/**
 * @swagger
 * /api/auth/users/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Rotate the refresh token and get a new access token
 *     description: Uses the `refresh_token` cookie. Each refresh token works once; re-using an old one signs out that whole session.
 *     security:
 *       - RefreshCookie: []
 *     responses:
 *       200: { description: New cookies set }
 *       401: { description: Missing, invalid, expired or reused refresh token (cookies cleared) }
 */
router.post('/refresh', refresh);

/**
 * @swagger
 * /api/auth/users/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Logout from this device
 *     description: Revokes the current refresh token and clears both cookies. Works even if the access token has expired.
 *     responses:
 *       200: { description: Logged out }
 */
router.post('/logout', logout);

/**
 * @swagger
 * /api/auth/users/logout-all:
 *   post:
 *     tags: [Auth]
 *     summary: Logout from all devices
 *     description: Revokes every refresh token and invalidates every access token already issued.
 *     security:
 *       - CookieAuth: []
 *     responses:
 *       200: { description: Logged out everywhere }
 *       401: { description: Unauthorized }
 */
router.post('/logout-all', authenticate, logoutAll);

/**
 * @swagger
 * /api/auth/users/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Request a password reset link
 *     description: Always returns 200 so it cannot reveal which emails are registered. The reset token is only ever sent by email (logged to the console in development until an email provider is configured).
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email }
 *     responses:
 *       200: { description: Reset link sent if the account exists }
 */
router.post('/forgot-password', validateSchema(forgotPasswordSchema), forgotPassword);

/**
 * @swagger
 * /api/auth/users/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Set a new password with a reset token
 *     description: The token is single-use and expires (default 30 minutes). Signs out every device.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, password]
 *             properties:
 *               token: { type: string }
 *               password: { type: string, minLength: 8 }
 *     responses:
 *       200: { description: Password reset }
 *       400: { description: Invalid or expired token }
 *       422: { description: Validation error }
 */
router.post('/reset-password', validateSchema(resetPasswordSchema), resetPassword);

/**
 * @swagger
 * /api/auth/users/change-password:
 *   post:
 *     tags: [Auth]
 *     summary: Change password while logged in
 *     description: Signs out every other device; this device gets fresh cookies.
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [currentPassword, newPassword]
 *             properties:
 *               currentPassword: { type: string }
 *               newPassword: { type: string, minLength: 8 }
 *     responses:
 *       200: { description: Password changed }
 *       400: { description: Current password is incorrect }
 *       401: { description: Unauthorized }
 */
router.post('/change-password', authenticate, validateSchema(changePasswordSchema), changePassword);

/**
 * @swagger
 * /api/auth/users/me:
 *   get:
 *     tags: [Auth]
 *     summary: Get current user profile
 *     security:
 *       - CookieAuth: []
 *     responses:
 *       200: { description: Success }
 *       401: { description: Unauthorized }
 */
router.get('/me', authenticate, getMe);

/**
 * @swagger
 * /api/auth/users/sessions:
 *   get:
 *     tags: [Auth]
 *     summary: List my active sessions (devices)
 *     security:
 *       - CookieAuth: []
 *     responses:
 *       200: { description: Success }
 *       401: { description: Unauthorized }
 */
router.get('/sessions', authenticate, getSessions);

module.exports = router;
