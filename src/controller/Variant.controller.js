'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError } = require('../utils/response');
const { buildThumbnailUrl, detectFormat, assignViews } = require('../config/images');
const { isId } = require('../utils/ids');

const variantInclude = { images: { orderBy: { position: 'asc' } } };

const toImages = (images = []) =>
  assignViews(
    images.map((img, i) => ({
      url: img.url,
      publicId: img.publicId || null,
      view: img.view || null,
      format: img.format || detectFormat(img.url),
      size: Number(img.size) || 0,
      position: i,
    }))
  );

const findVariant = (productId, variantId) =>
  isId(productId) && isId(variantId)
    ? prisma.variant.findFirst({ where: { id: variantId, productId }, include: variantInclude })
    : null;

const createVariant = async (req, res, next) => {
  try {
    const productId = req.params.id;
    const { color, size, sku, price, stock, images, thumbnail } = req.body;

    const product = isId(productId) ? await prisma.product.findUnique({ where: { id: productId } }) : null;
    if (!product) return sendError(res, 'Product not found.', 404);

    const gallery = toImages(images);
    const variant = await prisma.variant.create({
      data: {
        productId,
        color,
        size: size ?? null,
        sku,
        price: Number(price),
        stock: Number(stock),
        thumbnail: thumbnail || buildThumbnailUrl(gallery[0]?.url) || null,
        images: { create: gallery },
      },
      include: variantInclude,
    });

    return sendSuccess(res, { variant }, 'Variant created.', 201);
  } catch (err) {
    next(err);
  }
};

const updateVariant = async (req, res, next) => {
  try {
    const { id, variantId } = req.params;
    const existing = await findVariant(id, variantId);
    if (!existing) return sendError(res, 'Variant not found.', 404);

    const { color, size, sku, price, stock, images, thumbnail } = req.body;
    const data = {
      ...(color !== undefined && { color }),
      ...(size !== undefined && { size }),
      ...(sku !== undefined && { sku }),
      ...(price !== undefined && { price: Number(price) }),
      ...(stock !== undefined && { stock: Number(stock) }),
      ...(thumbnail !== undefined && { thumbnail }),
    };
    if (images !== undefined) {
      const gallery = toImages(images);
      data.images = { deleteMany: {}, create: gallery };
      if (thumbnail === undefined) data.thumbnail = buildThumbnailUrl(gallery[0]?.url) || null;
    }

    const variant = await prisma.variant.update({ where: { id: variantId }, data, include: variantInclude });
    return sendSuccess(res, { variant }, 'Variant updated.');
  } catch (err) {
    next(err);
  }
};

const deleteVariant = async (req, res, next) => {
  try {
    const { id, variantId } = req.params;
    const existing = await findVariant(id, variantId);
    if (!existing) return sendError(res, 'Variant not found.', 404);

    const inOrders = await prisma.orderItem.count({ where: { variantId } });
    if (inOrders > 0) {
      return sendError(res, 'Cannot delete a variant that appears in orders or carts. Set its stock to 0 instead.', 409);
    }

    await prisma.variant.delete({ where: { id: variantId } });
    return sendSuccess(res, {}, 'Variant deleted.');
  } catch (err) {
    next(err);
  }
};

const getVariant = async (req, res, next) => {
  try {
    const { id, variantId } = req.params;
    const variant = await findVariant(id, variantId);
    if (!variant) return sendError(res, 'Variant not found.', 404);

    const product = await prisma.product.findUnique({ where: { id }, select: { id: true, name: true } });
    return sendSuccess(res, { variant, product }, 'Variant fetched.');
  } catch (err) {
    next(err);
  }
};

module.exports = { createVariant, updateVariant, deleteVariant, getVariant };
