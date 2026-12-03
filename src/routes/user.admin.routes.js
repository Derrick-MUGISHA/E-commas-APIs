'use strict';

const express = require('express');
const { listUsers, getUser, updateUserRole } = require('../controller/User.controller');
const { authenticate, requireAdmin } = require('../middleware/Auth.middleware');
const { validateSchema } = require('../middleware/Zod.middleware');
const { userRoleSchema } = require('../validations/schemas');

const router = express.Router();
router.use(authenticate, requireAdmin);

/**
 * @swagger
 * /api/admin/users:
 *   get:
 *     tags: [Users (Admin)]
 *     summary: List users
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: query, name: search, description: Part of the email, schema: { type: string } }
 *       - { in: query, name: role, schema: { type: string, enum: [USER, SELLER, ADMIN] } }
 *       - { in: query, name: verified, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: 'Users with role, emailVerified, shop and orderCount' }
 */
router.get('/', listUsers);

/**
 * @swagger
 * /api/admin/users/{id}:
 *   get:
 *     tags: [Users (Admin)]
 *     summary: One user with their shop and 10 latest orders
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Success }
 *       404: { description: Not found }
 */
router.get('/:id', getUser);

/**
 * @swagger
 * /api/admin/users/{id}/role:
 *   patch:
 *     tags: [Users (Admin)]
 *     summary: Change a user's role
 *     description: Takes effect immediately. You cannot change your own role, nor demote a shop owner (suspend the shop instead).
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
 *               role: { type: string, enum: [USER, SELLER, ADMIN] }
 *     responses:
 *       200: { description: Updated }
 *       409: { description: User owns a shop }
 */
router.patch('/:id/role', validateSchema(userRoleSchema), updateUserRole);

module.exports = router;
