'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError, sendPaginated } = require('../utils/response');
const { logAction } = require('../utils/logger');
const { isId } = require('../utils/ids');

const ROLES = ['USER', 'SELLER', 'ADMIN'];

const pageParams = (query, defLimit) => {
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || defLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

// Never includes the password hash or token data.
const userSelect = {
  id: true,
  email: true,
  role: true,
  emailVerified: true,
  createdAt: true,
  shop: { select: { id: true, name: true, slug: true, status: true } },
  _count: { select: { orders: { where: { status: { not: 'CART' } } } } },
};

const formatUser = ({ _count, ...u }) => ({ ...u, orderCount: _count?.orders ?? 0 });

// GET /api/admin/users?search=&role=&verified=&page=&limit=
const listUsers = async (req, res, next) => {
  try {
    const { search, role, verified } = req.query;
    const { page, limit, skip } = pageParams(req.query, 20);

    const where = {};
    if (search) where.email = { contains: String(search), mode: 'insensitive' };
    if (role) {
      if (!ROLES.includes(role)) return sendError(res, 'Invalid role filter.', 400);
      where.role = role;
    }
    if (verified === 'true' || verified === 'false') where.emailVerified = verified === 'true';

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({ where, skip, take: limit, select: userSelect, orderBy: { createdAt: 'desc' } }),
    ]);
    return sendPaginated(res, users.map(formatUser), total, page, limit);
  } catch (err) {
    next(err);
  }
};

// GET /api/admin/users/:id - profile, shop and recent orders
const getUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const user = isId(id)
      ? await prisma.user.findUnique({
        where: { id },
        select: {
          ...userSelect,
          orders: {
            where: { status: { not: 'CART' } },
            select: { id: true, status: true, total: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 10,
          },
        },
      })
      : null;
    if (!user) return sendError(res, 'User not found.', 404);
    return sendSuccess(res, { user: formatUser(user) }, 'User fetched.');
  } catch (err) {
    next(err);
  }
};

// PATCH /api/admin/users/:id/role { role }
const updateUserRole = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role } = req.body;
    if (id === req.user.id) return sendError(res, 'You cannot change your own role.', 400);

    const user = isId(id) ? await prisma.user.findUnique({ where: { id }, include: { shop: true } }) : null;
    if (!user) return sendError(res, 'User not found.', 404);
    if (user.shop && role !== 'SELLER') {
      return sendError(res, 'This user owns a shop. Suspend the shop instead of changing the role.', 409);
    }

    // Role is read from the database on every request, so the change applies immediately.
    const updated = await prisma.user.update({ where: { id }, data: { role }, select: userSelect });
    await logAction(`SET_ROLE_${role}`, id, req.user.id);
    return sendSuccess(res, { user: formatUser(updated) }, 'Role updated.');
  } catch (err) {
    next(err);
  }
};

module.exports = { listUsers, getUser, updateUserRole };
