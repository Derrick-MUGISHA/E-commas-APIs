'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError, sendPaginated } = require('../utils/response');
const { logAction } = require('../utils/logger');
const { httpError, resolveUnit, deductStock } = require('../utils/stock');
const { isId } = require('../utils/ids');
const { assertPurchasable } = require('../utils/shops');
const { cancelOrderTx, paymentExpiry, CURRENCY } = require('../utils/orders');
const gateway = require('../utils/paymentGateway');

const ORDER_STATUSES = ['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'];

// Allowed manual status changes. PENDING -> PAID only happens through a payment.
const TRANSITIONS = {
  PENDING: ['CANCELLED'],
  PAID: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
};

const itemInclude = {
  include: {
    product: {
      select: {
        id: true, name: true, brand: true, thumbnail: true,
        category: { select: { name: true } },
        shop: { select: { id: true, name: true, slug: true } },
      },
    },
    variant: { select: { id: true, color: true, size: true, sku: true, thumbnail: true } },
  },
};

// Only what a customer needs to see about a payment: never card numbers.
const paymentSelect = {
  select: {
    reference: true, status: true, amount: true, currency: true,
    cardBrand: true, cardLast4: true, failureCode: true, createdAt: true, refundedAt: true,
  },
  orderBy: { createdAt: 'desc' },
};

const orderInclude = { items: itemInclude, payments: paymentSelect };

const pageParams = (query, defLimit) => {
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || defLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

/** Reserves stock for one line and returns its OrderItem data. `product` includes variants + shop. */
const reserveLine = async (tx, product, variantId, quantity, userId) => {
  assertPurchasable(product, userId);
  const unit = resolveUnit(product, variantId);
  await deductStock(tx, { productId: product.id, variantId: unit.variantId, quantity, label: unit.label });
  return { productId: product.id, variantId: unit.variantId, shopId: product.shopId, quantity, price: unit.price };
};

/**
 * Charges the card for a PENDING order. Success: order -> PAID. Decline: a FAILED payment is
 * recorded and the order stays PENDING (stock still reserved) so it can be retried with /pay.
 */
const chargeOrder = async (order, card, userId) => {
  const result = await gateway.charge({ amount: order.total, currency: CURRENCY, card });
  const paymentData = {
    reference: result.reference,
    orderId: order.id,
    userId,
    amount: order.total,
    currency: CURRENCY,
    cardBrand: result.cardBrand,
    cardLast4: result.cardLast4,
  };

  if (!result.succeeded) {
    await prisma.payment.create({ data: { ...paymentData, status: 'FAILED', failureCode: result.failureCode } });
    return { paid: false, result };
  }

  const payment = await prisma.$transaction(async (tx) => {
    // Guarded: if the order was paid, cancelled or expired meanwhile, nothing is captured.
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: 'PENDING' },
      data: { status: 'PAID', paidAt: new Date(), expiresAt: null },
    });
    if (count === 0) throw httpError('This order can no longer be paid.', 409);
    return tx.payment.create({ data: { ...paymentData, status: 'SUCCEEDED' }, select: paymentSelect.select });
  });
  await logAction('PAY_ORDER', order.id, userId);
  return { paid: true, payment };
};

/** 402 for a declined card: the order is kept (reserved until expiresAt) so the customer can retry. */
const sendDeclined = (res, result, order) => res.status(402).json({
  success: false,
  message: `${result.failureMessage} Your order is reserved until ${order.expiresAt.toISOString()}: `
    + `retry with POST /api/auth/orders/${order.id}/pay.`,
  code: result.failureCode,
  data: { paid: false, orderId: order.id, expiresAt: order.expiresAt },
});

/** Places an order (reserving stock) and pays for it in the same request. */
const purchase = async (req, res, placeFn, logName) => {
  if (req.user.role === 'ADMIN') return sendError(res, 'Admins cannot place orders.', 403);

  // Reject a malformed card before any stock is reserved.
  const invalid = gateway.validateCard(req.body.card);
  if (invalid) return sendError(res, invalid, 422);

  const order = await prisma.$transaction(placeFn);
  await logAction(logName, order.id, req.user.id);

  const charged = await chargeOrder(order, req.body.card, req.user.id);
  if (!charged.paid) return sendDeclined(res, charged.result, order);

  const paidOrder = await prisma.order.findUnique({ where: { id: order.id }, include: orderInclude });
  return sendSuccess(res, { paid: true, order: paidOrder }, 'Payment successful. Order placed.', 201);
};

// POST /api/auth/orders/buy - skip the cart: reserve stock, create the order and pay for it
const buy = async (req, res, next) => {
  try {
    const { productId, quantity, shippingAddress } = req.body;

    return await purchase(req, res, async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId }, include: { variants: true, shop: true } });
      if (!product) throw httpError('Product not found.', 404);

      const line = await reserveLine(tx, product, req.body.variantId || null, quantity, req.user.id);
      return tx.order.create({
        data: {
          userId: req.user.id,
          total: +(line.price * quantity).toFixed(2),
          status: 'PENDING',
          shippingAddress,
          expiresAt: paymentExpiry(),
          items: { create: [line] },
        },
      });
    }, 'PLACE_DIRECT_ORDER');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/orders - checkout: turn the cart into an order and pay for it
const placeOrder = async (req, res, next) => {
  try {
    return await purchase(req, res, async (tx) => {
      const cart = await tx.order.findFirst({
        where: { userId: req.user.id, status: 'CART' },
        include: { items: { include: { product: { include: { variants: true, shop: true } } } } },
      });
      if (!cart || cart.items.length === 0) throw httpError('Your cart is empty.', 400);

      let total = 0;
      for (const item of cart.items) {
        const line = await reserveLine(tx, item.product, item.variantId, item.quantity, req.user.id);
        // Charge the current price and record which shop sold the line
        await tx.orderItem.update({ where: { id: item.id }, data: { price: line.price, shopId: line.shopId } });
        total += line.price * item.quantity;
      }

      return tx.order.update({
        where: { id: cart.id },
        data: {
          status: 'PENDING',
          total: +total.toFixed(2),
          shippingAddress: req.body.shippingAddress,
          expiresAt: paymentExpiry(),
          createdAt: new Date(),
        },
      });
    }, 'PLACE_CART_ORDER');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/orders/:id/pay - dummy card payment
const payOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const order = isId(id) ? await prisma.order.findUnique({ where: { id } }) : null;
    // Someone else's order looks exactly like a missing one.
    if (!order || order.userId !== req.user.id || order.status === 'CART') return sendError(res, 'Order not found.', 404);
    if (order.status !== 'PENDING') return sendError(res, `This order is ${order.status.toLowerCase()} and cannot be paid.`, 409);

    if (order.expiresAt && order.expiresAt < new Date()) {
      await prisma.$transaction((tx) => cancelOrderTx(tx, order.id, ['PENDING'])).catch(() => {});
      return sendError(res, 'This order expired and its items were released. Please order again.', 409);
    }

    const { card } = req.body;
    const invalid = gateway.validateCard(card);
    if (invalid) return sendError(res, invalid, 422);

    const charged = await chargeOrder(order, card, req.user.id);
    if (!charged.paid) return sendDeclined(res, charged.result, order);
    return sendSuccess(res, { paid: true, orderStatus: 'PAID', payment: charged.payment }, 'Payment successful.');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/orders/:id/cancel - customer cancels before shipping (stock restored, payment refunded)
const cancelMyOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const order = isId(id) ? await prisma.order.findUnique({ where: { id } }) : null;
    if (!order || order.userId !== req.user.id || order.status === 'CART') return sendError(res, 'Order not found.', 404);

    const wasPaid = order.status === 'PAID';
    await prisma.$transaction((tx) => cancelOrderTx(tx, order.id, ['PENDING', 'PAID']));

    await logAction('CANCEL_ORDER', order.id, req.user.id);
    return sendSuccess(
      res,
      { cancelled: true, refunded: wasPaid },
      wasPaid ? 'Order cancelled and payment refunded.' : 'Order cancelled.',
    );
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/orders - my orders
const getMyOrders = async (req, res, next) => {
  try {
    const { status } = req.query;
    const { page, limit, skip } = pageParams(req.query, 10);

    const where = { userId: req.user.id, status: { not: 'CART' } };
    if (status) {
      if (!ORDER_STATUSES.includes(status)) return sendError(res, 'Invalid status filter.', 400);
      where.status = status;
    }

    const [total, orders] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({ where, skip, take: limit, include: orderInclude, orderBy: { createdAt: 'desc' } }),
    ]);

    return sendPaginated(res, orders, total, page, limit);
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/orders/:id
const getOrder = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return sendError(res, 'Invalid order ID format.', 400);
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { user: { select: { id: true, email: true } }, ...orderInclude },
    });

    const allowed = order && order.status !== 'CART' && (req.user.role === 'ADMIN' || order.userId === req.user.id);
    if (!allowed) return sendError(res, 'Order not found.', 404);

    return sendSuccess(res, { order }, 'Order fetched.');
  } catch (err) {
    next(err);
  }
};

// PATCH /api/auth/orders/:id/status
// Admin: any allowed transition. Seller: SHIPPED / DELIVERED, only for orders made up entirely of their shop's items.
const updateOrderStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!isId(req.params.id)) return sendError(res, 'Invalid order ID format.', 400);

    const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!order || order.status === 'CART') return sendError(res, 'Order not found.', 404);

    if (req.user.role === 'SELLER') {
      const shop = await prisma.shop.findUnique({ where: { ownerId: req.user.id } });
      const ownsAll = shop && order.items.length > 0 && order.items.every((i) => i.shopId === shop.id);
      if (!ownsAll) return sendError(res, 'Order not found.', 404);
      if (status === 'CANCELLED') return sendError(res, 'Access denied.', 403);
    }

    if (!(TRANSITIONS[order.status] || []).includes(status)) {
      return sendError(res, `Cannot change an order from ${order.status} to ${status}.`, 409);
    }

    await prisma.$transaction(async (tx) => {
      if (status === 'CANCELLED') return cancelOrderTx(tx, order.id, [order.status]);
      const { count } = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status } });
      if (count === 0) throw httpError('The order changed meanwhile. Reload and try again.', 409);
    });

    const updated = await prisma.order.findUnique({ where: { id: order.id }, include: orderInclude });
    await logAction('UPDATE_ORDER_STATUS', order.id, req.user.id);
    return sendSuccess(res, { order: updated }, 'Order status updated.');
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/orders/admin/all - admin: see all orders
const getAllOrders = async (req, res, next) => {
  try {
    const { status, userId } = req.query;
    const { page, limit, skip } = pageParams(req.query, 20);

    const where = { status: { not: 'CART' } };
    if (status) {
      if (!ORDER_STATUSES.includes(status)) return sendError(res, 'Invalid status filter.', 400);
      where.status = status;
    }
    if (userId) where.userId = userId;

    const [total, orders] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        skip,
        take: limit,
        include: { user: { select: { id: true, email: true } }, ...orderInclude },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return sendPaginated(res, orders, total, page, limit);
  } catch (err) {
    next(err);
  }
};

module.exports = { buy, placeOrder, payOrder, cancelMyOrder, getMyOrders, getOrder, updateOrderStatus, getAllOrders };
