'use strict';

const express = require('express');
const { getProducts, getProduct, getProductsByCategory } =
  require('../controller/Product.controller');

const router = express.Router();

/**
 * @swagger
 * /api/public/products:
 *   get:
 *     tags: [Products]
 *     summary: Browse products (open, no login, paginated)
 *     description: |
 *       Anyone can browse. Logging in is only needed to buy, and paying happens at purchase.
 *       Products of suspended shops are not listed.
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1, minimum: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 12, minimum: 1, maximum: 100 } }
 *       - { in: query, name: sort, schema: { type: string, enum: [newest, oldest, price_asc, price_desc, popular, name], default: newest } }
 *       - { in: query, name: search, description: 'Search product name, description, brand, category and shop name (alias q)', schema: { type: string } }
 *       - { in: query, name: categoryId, schema: { type: string } }
 *       - { in: query, name: shopId, schema: { type: string } }
 *       - { in: query, name: brand, schema: { type: string } }
 *       - { in: query, name: minPrice, schema: { type: number } }
 *       - { in: query, name: maxPrice, schema: { type: number } }
 *       - { in: query, name: inStock, description: 'true = only products that can be bought now', schema: { type: boolean } }
 *     responses:
 *       200:
 *         description: 'data: [products]; pagination: { page, limit, total, pages, hasNextPage, hasPrevPage }'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/PaginatedResponse' }
 *       400: { description: 'Invalid filter or sort' }
 */
router.get('/', getProducts);

/**
 * @swagger
 * /api/public/products/category/{categoryId}:
 *   get:
 *     tags: [Products]
 *     summary: Get products by category
 *     parameters:
 *       - in: path
 *         name: categoryId
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 12 }
 *     responses:
 *       200:
 *         description: Success
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/PaginatedResponse' }
 */
router.get('/category/:categoryId', getProductsByCategory);

/**
 * @swagger
 * /api/public/products/{id}:
 *   get:
 *     tags: [Products]
 *     summary: Get a single product with nested data
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Product detail returned entirely
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: 'boolean' }
 *                 message: { type: 'string' }
 *                 data: 
 *                   type: object
 *                   properties:
 *                     product: 
 *                       $ref: '#/components/schemas/Product'
 *                     avgRating: { type: 'number' }
 */
router.get('/:id', getProduct);

module.exports = router;
