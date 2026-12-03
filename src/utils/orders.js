'use strict';

const prisma = require('../config/db');
const { httpError, restoreStock } = require('./stock');

// How long a placed (stock-reserved) order waits for payment before it is cancelled.
const PAYMENT_TIMEOUT_MS = (Number(process.env.ORDER_PAYMENT_TIMEOUT_MINUTES) || 30) * 60e3;
const CURRENCY = process.env.PAYMENT_CURRENCY || 'USD';

const paymentExpiry = () => new Date(Date.now() + PAYMENT_TIMEOUT_MS);

/**
 * Cancels an order inside a transaction: claims it (so stock is never restored twice),
 * puts every item's stock back and refunds a successful payment.
 * `from` lists the statuses it may be cancelled from.
 */
const cancelOrderTx = async (tx, orderId, from = ['PENDING', 'PAID']) => {
  const { count } = await tx.order.updateMany({
    where: { id: orderId, status: { in: from } },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  if (count === 0) throw httpError('This order can no longer be cancelled.', 409);

  const items = await tx.orderItem.findMany({ where: { orderId } });
  for (const item of items) await restoreStock(tx, item);

  // Dummy refund: mark the captured payment as refunded.
  await tx.payment.updateMany({
    where: { orderId, status: 'SUCCEEDED' },
    data: { status: 'REFUNDED', refundedAt: new Date() },
  });
};

/** Cancels unpaid orders whose reservation has run out, releasing their stock. */
const expireUnpaidOrders = async () => {
  const expired = await prisma.order.findMany({
    where: { status: 'PENDING', expiresAt: { lt: new Date() } },
    select: { id: true },
    take: 200,
  });
  let cancelled = 0;
  for (const { id } of expired) {
    try {
      await prisma.$transaction((tx) => cancelOrderTx(tx, id, ['PENDING']));
      cancelled++;
    } catch (err) {
      if (err.statusCode !== 409) console.error('[orders] Failed to expire order', id, err.message);
    }
  }
  return cancelled;
};

/** Runs expireUnpaidOrders every minute (timer does not keep the process alive). */
const startOrderExpiryJob = () => {
  const run = () => expireUnpaidOrders()
    .then((n) => n && console.log(`[orders] Released stock from ${n} unpaid expired order(s).`))
    .catch((err) => console.error('[orders] Expiry job failed:', err.message));
  run();
  return setInterval(run, 60e3).unref();
};

module.exports = { cancelOrderTx, expireUnpaidOrders, startOrderExpiryJob, paymentExpiry, CURRENCY, PAYMENT_TIMEOUT_MS };
