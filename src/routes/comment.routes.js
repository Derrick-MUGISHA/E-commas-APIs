'use strict';

const express = require('express');
const {
    createComment,
    getComments,
    deleteComment,
    reactToComment,
    replyToComment,
} = require('../controller/Comment.controller');
const { authenticate } = require('../middleware/Auth.middleware');
const { validateSchema } = require('../middleware/Zod.middleware');
const { createCommentSchema, commentReactionSchema, commentReplySchema } = require('../validations/schemas');

const router = express.Router();


router.get('/', getComments);


router.post(
    '/',
    authenticate,
    validateSchema(createCommentSchema),
    createComment
);


router.post(
    '/:id/react',
    authenticate,
    validateSchema(commentReactionSchema),
    reactToComment
);


/**
 * @swagger
 * /api/public/comments/{id}/replies:
 *   post:
 *     tags: [Comments]
 *     summary: Reply to a comment
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               content: { type: string, example: Thanks for the review! }
 *     responses:
 *       201:
 *         description: Reply posted
 */
router.post('/:id/replies', authenticate, validateSchema(commentReplySchema), replyToComment);

router.delete('/:id', authenticate, deleteComment);

module.exports = router;