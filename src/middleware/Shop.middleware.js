'use strict';

const prisma = require('../config/db');
const { sendError } = require('../utils/response');
const { isId } = require('../utils/ids');

/** Loads the caller's shop into req.shop, or 404 if they have none. Use after authenticate. */
const requireOwnShop = async (req, res, next) => {
  try {
    const shop = await prisma.shop.findUnique({ where: { ownerId: req.user.id } });
    if (!shop) return sendError(res, 'You do not have a shop yet.', 404);
    req.shop = shop;
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Admins manage every product; a seller only the products of their own active shop.
 * Reads the product id from req.params[param]. Use after authenticate + requireAdminOrSeller.
 */
const canManageProduct = (param = 'id') => async (req, res, next) => {
  try {
    if (req.user.role === 'ADMIN') return next();

    const productId = req.params[param];
    const product = isId(productId)
      ? await prisma.product.findUnique({ where: { id: productId }, select: { shopId: true } })
      : null;
    if (!product) return sendError(res, 'Product not found.', 404);

    const shop = await prisma.shop.findUnique({ where: { ownerId: req.user.id } });
    if (!shop || product.shopId !== shop.id) return sendError(res, 'Access denied.', 403);
    if (shop.status !== 'ACTIVE') return sendError(res, 'Your shop is suspended.', 403);

    req.shop = shop;
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = { requireOwnShop, canManageProduct };
