'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError } = require('../utils/response');
const { isId } = require('../utils/ids');

const author = { select: { id: true, email: true } };

// Public responses never expose a customer's email: "john@example.com" -> "jo***".
const maskEmail = (email = '') => `${email.split('@')[0].slice(0, 2)}***`;
const publicAuthor = (u) => (u ? { id: u.id, name: maskEmail(u.email) } : null);
const publicReply = ({ user, userId, ...r }) => ({ ...r, author: publicAuthor(user) });
const countReactions = (reactions) => ({
  likes: reactions.filter((r) => r.type === 'LIKE').length,
  dislikes: reactions.filter((r) => r.type === 'DISLIKE').length,
});

// POST /api/public/comments
const createComment = async (req, res, next) => {
  try {
    const { content, rating, productId } = req.body;

    const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) return sendError(res, 'Product not found.', 404);

    const comment = await prisma.comment.create({
      data: { content, rating: rating ?? null, productId, userId: req.user.id },
      include: { user: author },
    });

    return sendSuccess(res, { comment: publicReply(comment) }, 'Comment posted.', 201);
  } catch (err) {
    next(err);
  }
};

// GET /api/public/comments?productId=...
const getComments = async (req, res, next) => {
  try {
    const { productId } = req.query;
    if (!productId) return sendError(res, 'productId is required.', 400);
    if (!isId(productId)) return sendError(res, 'Invalid product ID format.', 400);

    const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) return sendError(res, 'Product not found.', 404);

    const rows = await prisma.comment.findMany({
      where: { productId },
      orderBy: { createdAt: 'desc' },
      include: {
        user: author,
        reactions: { select: { userId: true, type: true } },
        replies: { orderBy: { createdAt: 'asc' }, include: { user: author } },
      },
    });

    // Who reacted is private: only the counts are returned.
    const comments = rows.map(({ reactions, replies, ...c }) => ({
      ...publicReply(c),
      ...countReactions(reactions),
      replies: replies.map(publicReply),
    }));

    return sendSuccess(res, { comments, total: comments.length }, 'Comments fetched.');
  } catch (err) {
    next(err);
  }
};

// DELETE /api/public/comments/:id
const deleteComment = async (req, res, next) => {
  try {
    const { id } = req.params;
    const comment = isId(id) ? await prisma.comment.findUnique({ where: { id } }) : null;
    if (!comment) return sendError(res, 'Comment not found.', 404);

    if (req.user.role !== 'ADMIN' && comment.userId !== req.user.id) {
      return sendError(res, 'Access denied.', 403);
    }

    await prisma.comment.delete({ where: { id } }); // replies + reactions cascade
    return sendSuccess(res, {}, 'Comment deleted.');
  } catch (err) {
    next(err);
  }
};

// POST /api/public/comments/:id/react  { type: LIKE | DISLIKE }  - same type again toggles it off
const reactToComment = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { type } = req.body;

    const comment = isId(id) ? await prisma.comment.findUnique({ where: { id } }) : null;
    if (!comment) return sendError(res, 'Comment not found.', 404);

    const key = { commentId_userId: { commentId: id, userId: req.user.id } };
    const existing = await prisma.commentReaction.findUnique({ where: key });

    if (existing && existing.type === type) {
      await prisma.commentReaction.delete({ where: key });
    } else {
      await prisma.commentReaction.upsert({
        where: key,
        update: { type },
        create: { commentId: id, userId: req.user.id, type },
      });
    }

    const reactions = await prisma.commentReaction.findMany({ where: { commentId: id }, select: { userId: true, type: true } });
    const mine = reactions.find((r) => r.userId === req.user.id);
    return sendSuccess(res, { ...countReactions(reactions), myReaction: mine ? mine.type : null }, 'Reaction updated.');
  } catch (err) {
    next(err);
  }
};

// POST /api/public/comments/:id/replies  { content }
const replyToComment = async (req, res, next) => {
  try {
    const { id } = req.params;
    const comment = isId(id) ? await prisma.comment.findUnique({ where: { id } }) : null;
    if (!comment) return sendError(res, 'Comment not found.', 404);

    const reply = await prisma.commentReply.create({
      data: { commentId: id, userId: req.user.id, content: req.body.content },
      include: { user: author },
    });
    return sendSuccess(res, { reply: publicReply(reply) }, 'Reply posted.', 201);
  } catch (err) {
    next(err);
  }
};

module.exports = { createComment, getComments, deleteComment, reactToComment, replyToComment };
