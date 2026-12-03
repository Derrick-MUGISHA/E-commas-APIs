'use strict';

/**
 * Cart is an Order with status CART. One active cart per user.
 */

const prisma = require('../config/db');
const { sendSuccess, sendError } = require('../utils/response');
const { resolveUnit } = require('../utils/stock');
const { assertPurchasable } = require('../utils/shops');
const { buildThumbnailUrl } = require('../config/images');
const { isId } = require('../utils/ids');

const cartInclude = {
  items: {
    orderBy: { id: 'asc' },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          thumbnail: true,
          stock: true,
          category: { select: { name: true } },
          shop: { select: { id: true, name: true, slug: true } },
          images: { orderBy: { position: 'asc' }, take: 1 },
        },
      },
      variant: true,
    },
  },
};

const getOrCreateCart = async (userId, db = prisma) => {
  const cart = await db.order.findFirst({ where: { userId, status: 'CART' }, include: cartInclude });
  if (cart) return cart;
  return db.order.create({ data: { userId, total: 0, status: 'CART' }, include: cartInclude });
};

const recomputeTotal = async (orderId, db = prisma) => {
  const items = await db.orderItem.findMany({ where: { orderId } });
  const total = +items.reduce((sum, i) => sum + i.price * i.quantity, 0).toFixed(2);
  await db.order.update({ where: { id: orderId }, data: { total } });
};

const formatCart = (cart) => ({
  id: cart.id,
  items: (cart.items || []).map((item) => ({
    id: item.id,
    productId: item.productId,
    productName: item.product?.name,
    thumbnail:
      item.variant?.thumbnail || item.product?.thumbnail || buildThumbnailUrl(item.product?.images?.[0]?.url) || null,
    category: item.product?.category?.name,
    shop: item.product?.shop || null,
    variant: item.variant
      ? { id: item.variant.id, color: item.variant.color, size: item.variant.size, sku: item.variant.sku }
      : null,
    inStock: (item.variant ? item.variant.stock : item.product?.stock ?? 0) >= item.quantity,
    quantity: item.quantity,
    unitPrice: item.price,
    subtotal: +(item.price * item.quantity).toFixed(2),
  })),
  total: +(cart.total || 0).toFixed(2),
  itemCount: (cart.items || []).reduce((sum, i) => sum + i.quantity, 0),
});

const findOwnCartItem = async (itemId, userId) => {
  if (!isId(itemId)) return null;
  const item = await prisma.orderItem.findUnique({
    where: { id: itemId },
    include: { order: true, product: { include: { variants: true } } },
  });
  if (!item || item.order.userId !== userId || item.order.status !== 'CART') return null;
  return item;
};

// GET /api/auth/cart
const getCart = async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user.id);
    return sendSuccess(res, { cart: formatCart(cart) }, 'Cart fetched.');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/cart/items
const addToCart = async (req, res, next) => {
  try {
    const { productId, quantity } = req.body;
    const variantId = req.body.variantId || null;
    const qty = Number(quantity) || 1;

    const product = await prisma.product.findUnique({ where: { id: productId }, include: { variants: true, shop: true } });
    if (!product) return sendError(res, 'Product not found.', 404);
    assertPurchasable(product, req.user.id);

    const unit = resolveUnit(product, variantId);
    if (unit.stock < qty) return sendError(res, `Only ${unit.stock} in stock.`, 400);

    const cart = await getOrCreateCart(req.user.id);
    const existing = cart.items.find((i) => i.productId === productId && (i.variantId || null) === unit.variantId);

    if (existing) {
      const newQty = existing.quantity + qty;
      if (unit.stock < newQty) return sendError(res, `Only ${unit.stock} in stock.`, 400);
      await prisma.orderItem.update({ where: { id: existing.id }, data: { quantity: newQty, price: unit.price } });
    } else {
      await prisma.orderItem.create({
        data: { orderId: cart.id, productId, variantId: unit.variantId, quantity: qty, price: unit.price },
      });
    }

    await recomputeTotal(cart.id);
    const updatedCart = await getOrCreateCart(req.user.id);
    return sendSuccess(res, { cart: formatCart(updatedCart) }, 'Item added to cart.');
  } catch (err) {
    next(err);
  }
};

// PATCH /api/auth/cart/items/:itemId
const updateCartItem = async (req, res, next) => {
  try {
    const qty = Number(req.body.quantity);
    const item = await findOwnCartItem(req.params.itemId, req.user.id);
    if (!item) return sendError(res, 'Cart item not found.', 404);

    const unit = resolveUnit(item.product, item.variantId);
    if (unit.stock < qty) return sendError(res, `Only ${unit.stock} in stock.`, 400);

    await prisma.orderItem.update({ where: { id: item.id }, data: { quantity: qty } });
    await recomputeTotal(item.orderId);

    const cart = await getOrCreateCart(req.user.id);
    return sendSuccess(res, { cart: formatCart(cart) }, 'Cart item updated.');
  } catch (err) {
    next(err);
  }
};

// DELETE /api/auth/cart/items/:itemId
const removeFromCart = async (req, res, next) => {
  try {
    const item = await findOwnCartItem(req.params.itemId, req.user.id);
    if (!item) return sendError(res, 'Cart item not found.', 404);

    await prisma.orderItem.delete({ where: { id: item.id } });
    await recomputeTotal(item.orderId);

    const cart = await getOrCreateCart(req.user.id);
    return sendSuccess(res, { cart: formatCart(cart) }, 'Item removed from cart.');
  } catch (err) {
    next(err);
  }
};

// DELETE /api/auth/cart
const clearCart = async (req, res, next) => {
  try {
    const cart = await prisma.order.findFirst({ where: { userId: req.user.id, status: 'CART' } });
    if (cart) {
      await prisma.$transaction([
        prisma.orderItem.deleteMany({ where: { orderId: cart.id } }),
        prisma.order.update({ where: { id: cart.id }, data: { total: 0 } }),
      ]);
    }
    return sendSuccess(res, {}, 'Cart cleared.');
  } catch (err) {
    next(err);
  }
};

module.exports = { getCart, addToCart, updateCartItem, removeFromCart, clearCart };
