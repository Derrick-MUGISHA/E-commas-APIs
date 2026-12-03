'use strict';

const express = require('express');
const {
  listShops, getShop, getShopProducts, createShop, getMyShop, updateMyShop, getMyShopOrders, setShopStatus,
} = require('../controller/Shop.controller');
const { authenticate, requireAdmin, requireRole } = require('../middleware/Auth.middleware');
const { requireOwnShop } = require('../middleware/Shop.middleware');
const { validateSchema } = require('../middleware/Zod.middleware');
const { shopCreateSchema, shopUpdateSchema, shopStatusSchema } = require('../validations/schemas');

const router = express.Router();
const seller = [authenticate, requireRole('SELLER'), requireOwnShop];

/**
 * @swagger
 * /api/shops:
 *   get:
 *     tags: [Shops]
 *     summary: List active shops
 *     parameters:
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: Success }
 *   post:
 *     tags: [Shops]
 *     summary: Open a shop (logged-in customer becomes a SELLER)
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ShopRequest' }
 *     responses:
 *       201: { description: Shop created }
 *       409: { description: Already has a shop / name taken }
 */
router.get('/', listShops);
router.post('/', authenticate, validateSchema(shopCreateSchema), createShop);

/**
 * @swagger
 * /api/shops/me:
 *   get:
 *     tags: [Shops]
 *     summary: My shop with sales stats (seller)
 *     security:
 *       - CookieAuth: []
 *     responses:
 *       200: { description: 'data: { shop, stats: { productCount, outOfStockProducts, ordersSold, unitsSold, revenue } }' }
 *       404: { description: No shop yet }
 *   patch:
 *     tags: [Shops]
 *     summary: Update my shop (seller)
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ShopRequest' }
 *     responses:
 *       200: { description: Updated }
 */
router.get('/me', ...seller, getMyShop);
router.patch('/me', ...seller, validateSchema(shopUpdateSchema), updateMyShop);

/**
 * @swagger
 * /api/shops/me/orders:
 *   get:
 *     tags: [Shops]
 *     summary: Orders containing my shop's items (seller)
 *     description: Only the seller's own lines are returned. The shipping address is included once the order is paid.
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [PENDING, PAID, SHIPPED, DELIVERED, CANCELLED] } }
 *     responses:
 *       200: { description: Success }
 */
router.get('/me/orders', ...seller, getMyShopOrders);

/**
 * @swagger
 * /api/shops/{id}/status:
 *   patch:
 *     tags: [Shops]
 *     summary: Suspend or reactivate a shop (admin)
 *     description: A suspended shop and its products are hidden from the store and cannot be bought.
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
 *             properties:
 *               status: { type: string, enum: [ACTIVE, SUSPENDED] }
 *     responses:
 *       200: { description: Updated }
 */
router.patch('/:id/status', authenticate, requireAdmin, validateSchema(shopStatusSchema), setShopStatus);

/**
 * @swagger
 * /api/shops/{idOrSlug}:
 *   get:
 *     tags: [Shops]
 *     summary: One active shop, by id or slug
 *     parameters:
 *       - { in: path, name: idOrSlug, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Success }
 *       404: { description: Not found }
 * /api/shops/{idOrSlug}/products:
 *   get:
 *     tags: [Shops]
 *     summary: Products of a shop
 *     parameters:
 *       - { in: path, name: idOrSlug, required: true, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: Success }
 */
router.get('/:idOrSlug', getShop);
router.get('/:idOrSlug/products', getShopProducts);

module.exports = router;
