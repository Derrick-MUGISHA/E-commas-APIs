'use strict';

const { verifyAccessToken } = require('../utils/jwt');
const { ACCESS_COOKIE } = require('../utils/cookies');
const { sendError } = require('../utils/response');
const prisma = require('../config/db');

const authenticate = async (req, res, next) => {
  // The access token is only accepted from its httpOnly cookie.
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) return sendError(res, 'Authentication required.', 401);

  let decoded;
  try {
    decoded = verifyAccessToken(token);
  } catch (err) {
    // `code` tells the client to call POST /api/auth/users/refresh and retry.
    const expired = err.name === 'TokenExpiredError';
    return res.status(401).json({
      success: false,
      message: expired ? 'Session expired.' : 'Authentication required.',
      code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
    });
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: decoded.sub } });
    // tokenVersion changes on logout-all / password change / reset, revoking older tokens.
    if (!user || user.tokenVersion !== decoded.tv) {
      return res.status(401).json({ success: false, message: 'Authentication required.', code: 'TOKEN_REVOKED' });
    }
    const { password, ...safeUser } = user;
    req.user = safeUser; // role is read from the database, so role changes apply immediately
    next();
  } catch (err) {
    next(err);
  }
};

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return sendError(res, 'Authentication required.', 401);
  // Don't tell callers which role would have been accepted.
  if (!roles.includes(req.user.role)) return sendError(res, 'Access denied.', 403);
  next();
};

const requireAdmin = requireRole('ADMIN');
const requireAdminOrSeller = requireRole('ADMIN', 'SELLER');

module.exports = { authenticate, requireRole, requireAdmin, requireAdminOrSeller };
