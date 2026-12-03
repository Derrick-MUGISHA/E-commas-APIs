'use strict';

const express = require('express');
const {
  buy, placeOrder, payOrder, cancelMyOrder, getMyOrders, getOrder, updateOrderStatus, getAllOrders,
} = require('../controller/Order.controller');
const { authenticate, requireAdmin, requireAdminOrSeller } = require('../middleware/Auth.middleware');
const { validateSchema } = require('../middleware/Zod.middleware');
const { buySchema, checkoutSchema, paymentSchema, updateOrderStatusSchema } = require('../validations/schemas');

const router = express.Router();

/**
 * @swagger
 * /api/auth/orders/buy:
 *   post:
 *     tags: [Orders]
 *     summary: Buy one product now and pay (skips the cart)
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [productId, quantity, shippingAddress, card]
 *             properties:
 *               productId: { type: string }
 *               variantId: { type: string, description: 'Required if the product has variants' }
 *               quantity: { type: integer, minimum: 1 }
 *               shippingAddress: { $ref: '#/components/schemas/ShippingAddress' }
 *               card: { $ref: '#/components/schemas/Card' }
 *     responses:
 *       201: { description: 'Paid. data: { paid: true, order } (order status PAID)' }
 *       402: { description: 'Card declined. data: { paid: false, orderId, expiresAt }; retry with /pay' }
 *       422: { description: 'Invalid body or card details (nothing reserved)' }
 *       400: { description: 'Insufficient stock / product unavailable' }
 *       403: { description: 'Admins cannot place orders' }
 */
router.post('/buy', authenticate, validateSchema(buySchema), buy);

/**
 * @swagger
 * /api/auth/orders:
 *   post:
 *     tags: [Orders]
 *     summary: Checkout the cart and pay
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [shippingAddress, card]
 *             properties:
 *               shippingAddress: { $ref: '#/components/schemas/ShippingAddress' }
 *               card: { $ref: '#/components/schemas/Card' }
 *     responses:
 *       201: { description: 'Paid. data: { paid: true, order } (order status PAID)' }
 *       402: { description: 'Card declined. data: { paid: false, orderId, expiresAt }; retry with /pay' }
 *       400: { description: 'Empty cart / insufficient stock' }
 *   get:
 *     tags: [Orders]
 *     summary: My orders
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [PENDING, PAID, SHIPPED, DELIVERED, CANCELLED] } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: 'Success' }
 */
router.post('/', authenticate, validateSchema(checkoutSchema), placeOrder);
router.get('/', authenticate, getMyOrders);

/**
 * @swagger
 * /api/auth/orders/admin/all:
 *   get:
 *     tags: [Orders]
 *     summary: All orders (admin)
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: userId, schema: { type: string } }
 *     responses:
 *       200: { description: 'Success' }
 */
router.get('/admin/all', authenticate, requireAdmin, getAllOrders);

/**
 * @swagger
 * /api/auth/orders/{id}:
 *   get:
 *     tags: [Orders]
 *     summary: One order (owner or admin), with its payments
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: 'Success' }
 *       404: { description: 'Not found' }
 */
router.get('/:id', authenticate, getOrder);

/**
 * @swagger
 * /api/auth/orders/{id}/pay:
 *   post:
 *     tags: [Orders]
 *     summary: Retry payment for an order whose card was declined
 *     description: |
 *       No real money moves. Test cards (any future expiry, any 3-digit CVC):
 *       `4242 4242 4242 4242` succeeds (as does any other valid card number);
 *       `4000 0000 0000 0002` card_declined; `4000 0000 0000 9995` insufficient_funds;
 *       `4000 0000 0000 0069` expired_card; `4000 0000 0000 0127` incorrect_cvc.
 *       A declined payment returns 402 and the order stays PENDING, so it can be retried.
 *       Only the card brand and last 4 digits are stored.
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [card]
 *             properties:
 *               card: { $ref: '#/components/schemas/Card' }
 *     responses:
 *       200: { description: 'Paid. data: { paid: true, orderStatus: PAID, payment }' }
 *       402: { description: 'Declined. code: card_declined | insufficient_funds | expired_card | incorrect_cvc' }
 *       409: { description: 'Order already paid, cancelled or expired' }
 *       422: { description: 'Invalid card details' }
 */
router.post('/:id/pay', authenticate, validateSchema(paymentSchema), payOrder);

/**
 * @swagger
 * /api/auth/orders/{id}/cancel:
 *   post:
 *     tags: [Orders]
 *     summary: Cancel my order before it ships
 *     description: "Restores the stock. A paid order is refunded. `data` is `{ cancelled: true, refunded }`."
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: 'Cancelled' }
 *       409: { description: 'Already shipped, delivered or cancelled' }
 */
router.post('/:id/cancel', authenticate, cancelMyOrder);

/**
 * @swagger
 * /api/auth/orders/{id}/status:
 *   patch:
 *     tags: [Orders]
 *     summary: Move an order forward (admin, or the seller of every item in it)
 *     description: |
 *       Allowed: PENDING -> CANCELLED, PAID -> SHIPPED | CANCELLED, SHIPPED -> DELIVERED.
 *       Sellers may only set SHIPPED / DELIVERED. Cancelling restores stock and refunds a paid order.
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status: { type: string, enum: [SHIPPED, DELIVERED, CANCELLED] }
 *     responses:
 *       200: { description: 'Updated' }
 *       409: { description: 'Transition not allowed' }
 */
router.patch(
  '/:id/status',
  authenticate,
  requireAdminOrSeller,
  validateSchema(updateOrderStatusSchema),
  updateOrderStatus,
);

module.exports = router;
