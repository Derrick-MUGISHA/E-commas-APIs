'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError, sendPaginated } = require('../utils/response');
const { logAction } = require('../utils/logger');
const {
  MIN_PRODUCT_IMAGES,
  MAX_PRODUCT_IMAGES,
  buildThumbnailUrl,
  detectFormat,
  assignViews,
  withGallery,
} = require('../config/images');
const { destroyAssets } = require('../middleware/upload.middleware');
const { isId } = require('../utils/ids');
const { shopSummary } = require('../utils/shops');

// Products of suspended shops are hidden from the storefront. Platform products (no shop) are always shown.
const visible = { OR: [{ shopId: null }, { shop: { status: 'ACTIVE' } }] };

const imagesOrder = { orderBy: { position: 'asc' } };

// Relations returned with every product
const productInclude = {
  category: { select: { id: true, name: true } },
  shop: shopSummary,
  images: imagesOrder,
  variants: { include: { images: imagesOrder }, orderBy: { createdAt: 'asc' } },
};

const listInclude = {
  category: { select: { id: true, name: true } },
  shop: shopSummary,
  images: imagesOrder,
  variants: { select: { id: true, color: true, size: true, sku: true, price: true, stock: true, thumbnail: true } },
};

/** Normalise JSON image input ({url, view?, format?, size?}) into ProductImage rows. */
const normaliseImages = (images = [], existing = []) =>
  assignViews(
    images.map((img, i) => ({
      url: img.url,
      publicId: img.publicId || null,
      view: img.view ? String(img.view).toUpperCase() : null,
      format: img.format ? String(img.format).toUpperCase() : detectFormat(img.url),
      size: Number(img.size) || 0,
      position: existing.length + i,
    })),
    existing
  );

const variantCreateData = (v) => {
  const images = normaliseImages(v.images || []);
  return {
    color: v.color,
    size: v.size ?? null,
    sku: v.sku,
    price: Number(v.price),
    stock: Number(v.stock),
    thumbnail: v.thumbnail || buildThumbnailUrl(images[0]?.url) || null,
    images: { create: images },
  };
};

const galleryError = (count) =>
  `A product needs at least ${MIN_PRODUCT_IMAGES} image views (got ${count}). Max ${MAX_PRODUCT_IMAGES}.`;

const pageParams = (query, defLimit) => {
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || defLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

// --- Public ---

// `id` as a tie-breaker keeps pages stable when many products share a price or date.
const SORTS = {
  newest: [{ createdAt: 'desc' }, { id: 'asc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  price_asc: [{ price: 'asc' }, { id: 'asc' }],
  price_desc: [{ price: 'desc' }, { id: 'asc' }],
  popular: [{ orderCount: 'desc' }, { id: 'asc' }],
  name: [{ name: 'asc' }, { id: 'asc' }],
};

// GET /api/public/products - open, paginated catalogue
const getProducts = async (req, res, next) => {
  try {
    const { categoryId, shopId, brand, minPrice, maxPrice, inStock } = req.query;
    const search = String(req.query.search ?? req.query.q ?? '').trim().slice(0, 100);
    const sort = req.query.sort || 'newest';
    if (!SORTS[sort]) return sendError(res, `Invalid sort. Use one of: ${Object.keys(SORTS).join(', ')}.`, 400);
    const { page, limit, skip } = pageParams(req.query, 12);

    const where = { AND: [visible] };
    // In stock = the product itself, or at least one of its variants, has stock left.
    if (inStock === 'true') {
      where.AND.push({ OR: [{ stock: { gt: 0 }, variants: { none: {} } }, { variants: { some: { stock: { gt: 0 } } } }] });
    }
    if (shopId) {
      if (!isId(shopId)) return sendError(res, 'Invalid shop ID format.', 400);
      where.shopId = shopId;
    }
    if (categoryId) {
      if (!isId(categoryId)) return sendError(res, 'Invalid category ID format.', 400);
      where.categoryId = categoryId;
    }
    if (brand) where.brand = { contains: brand, mode: 'insensitive' };
    // Search across what a shopper would type: product, brand, category or shop name.
    if (search) {
      const has = { contains: search, mode: 'insensitive' };
      where.AND.push({
        OR: [
          { name: has },
          { description: has },
          { brand: has },
          { category: { name: has } },
          { shop: { name: has } },
        ],
      });
    }
    if (minPrice || maxPrice) {
      where.price = {
        ...(minPrice && { gte: Number(minPrice) }),
        ...(maxPrice && { lte: Number(maxPrice) }),
      };
    }

    const [total, rows] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({ where, skip, take: limit, include: listInclude, orderBy: SORTS[sort] }),
    ]);

    return sendPaginated(res, rows.map(withGallery), total, page, limit);
  } catch (err) {
    next(err);
  }
};

const getProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return sendError(res, 'Invalid product ID format.', 400);

    const product = await prisma.product.findFirst({ where: { id, ...visible }, include: productInclude });
    if (!product) return sendError(res, 'Product not found.', 404);

    const agg = await prisma.comment.aggregate({
      where: { productId: id, rating: { not: null } },
      _avg: { rating: true },
      _count: { rating: true },
    });
    const avgRating = agg._avg.rating !== null ? agg._avg.rating.toFixed(1) : null;

    return sendSuccess(
      res,
      { product: { ...withGallery(product), avgRating, ratingCount: agg._count.rating } },
      'Product fetched.'
    );
  } catch (err) {
    next(err);
  }
};

const getProductsByCategory = async (req, res, next) => {
  try {
    const { categoryId } = req.params;
    if (!isId(categoryId)) return sendError(res, 'Invalid category ID format.', 400);
    const { page, limit, skip } = pageParams(req.query, 12);

    const [total, products] = await Promise.all([
      prisma.product.count({ where: { categoryId, ...visible } }),
      prisma.product.findMany({
        where: { categoryId, ...visible },
        skip,
        take: limit,
        include: listInclude,
        orderBy: SORTS.newest,
      }),
    ]);

    return sendPaginated(res, products.map(withGallery), total, page, limit);
  } catch (err) {
    next(err);
  }
};

// --- Admin / Seller ---

/** Seller: their own active shop. Admin: the shop named in the body, if any (null = platform product). */
const resolveShopId = async (req) => {
  if (req.user.role === 'SELLER') {
    const shop = await prisma.shop.findUnique({ where: { ownerId: req.user.id } });
    if (!shop) return { error: ['Create your shop before adding products.', 403] };
    if (shop.status !== 'ACTIVE') return { error: ['Your shop is suspended.', 403] };
    return { shopId: shop.id };
  }
  if (!req.body.shopId) return { shopId: null };
  const shop = await prisma.shop.findUnique({ where: { id: req.body.shopId }, select: { id: true } });
  return shop ? { shopId: shop.id } : { error: ['Specified shop does not exist.', 400] };
};

const createProduct = async (req, res, next) => {
  try {
    const { name, description, categoryId, brand, price, stock, variants, images, thumbnail } = req.body;

    const owner = await resolveShopId(req);
    if (owner.error) return sendError(res, ...owner.error);

    const categoryExists = await prisma.category.findUnique({ where: { id: categoryId } });
    if (!categoryExists) return sendError(res, 'Specified category does not exist.', 400);

    // Images are optional at creation (they can be uploaded later), but if given the gallery must be complete
    // An empty list means "no images yet"
    if (images && images.length > 0 && images.length < MIN_PRODUCT_IMAGES) {
      return sendError(res, galleryError(images.length), 400);
    }

    const gallery = normaliseImages(images || []);
    const product = await prisma.product.create({
      data: {
        name,
        description,
        categoryId,
        shopId: owner.shopId,
        brand,
        price: Number(price),
        stock: Number(stock),
        thumbnail: thumbnail || buildThumbnailUrl(gallery[0]?.url) || null,
        images: { create: gallery },
        variants: { create: (variants || []).map(variantCreateData) },
      },
      include: productInclude,
    });

    await logAction('CREATE_PRODUCT', product.id, req.user.id);
    return sendSuccess(res, { product: withGallery(product) }, 'Product created.', 201);
  } catch (err) {
    next(err);
  }
};

const updateProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return sendError(res, 'Invalid product ID format.', 400);
    const { name, description, categoryId, brand, price, stock, variants, images, thumbnail } = req.body;

    const existing = await prisma.product.findUnique({ where: { id }, include: { images: true } });
    if (!existing) return sendError(res, 'Product not found.', 404);

    if (categoryId) {
      const categoryExists = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!categoryExists) return sendError(res, 'Specified category does not exist.', 400);
    }
    if (images !== undefined && images.length < MIN_PRODUCT_IMAGES) {
      return sendError(res, galleryError(images.length), 400);
    }

    const data = { name, description, categoryId, brand };
    // Only an admin can move a product to another shop (or back to the platform with null).
    if (req.user.role === 'ADMIN' && req.body.shopId !== undefined) {
      const owner = await resolveShopId(req);
      if (owner.error) return sendError(res, ...owner.error);
      data.shopId = owner.shopId;
    }
    if (price !== undefined) data.price = Number(price);
    if (stock !== undefined) data.stock = Number(stock);
    if (images !== undefined) {
      const gallery = normaliseImages(images);
      data.images = { deleteMany: {}, create: gallery }; // replace the whole gallery
      if (thumbnail === undefined) data.thumbnail = buildThumbnailUrl(gallery[0].url);
    }
    if (thumbnail !== undefined) data.thumbnail = thumbnail;

    if (variants !== undefined) {
      const inOrders = await prisma.orderItem.count({ where: { productId: id, variantId: { not: null } } });
      if (inOrders > 0) {
        return sendError(res, 'This product has variants in orders; edit them via the variant endpoints instead.', 409);
      }
    }

    const product = await prisma.$transaction(async (tx) => {
      if (variants !== undefined) {
        await tx.variant.deleteMany({ where: { productId: id } });
        for (const v of variants) {
          await tx.variant.create({ data: { ...variantCreateData(v), productId: id } });
        }
      }
      return tx.product.update({ where: { id }, data, include: productInclude });
    });

    if (images !== undefined) {
      const keptUrls = new Set(images.map((i) => i.url));
      await destroyAssets(existing.images.filter((i) => !keptUrls.has(i.url)).map((i) => i.publicId));
    }

    await logAction('UPDATE_PRODUCT', product.id, req.user.id);
    return sendSuccess(res, { product: withGallery(product) }, 'Product updated.');
  } catch (err) {
    next(err);
  }
};

const deleteProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return sendError(res, 'Invalid product ID format.', 400);

    const product = await prisma.product.findUnique({
      where: { id },
      include: { images: true, variants: { include: { images: true } } },
    });
    if (!product) return sendError(res, 'Product not found.', 404);

    const ordered = await prisma.orderItem.count({ where: { productId: id } });
    if (ordered > 0) {
      return sendError(res, 'Cannot delete a product that appears in orders or carts. Set its stock to 0 instead.', 409);
    }

    await prisma.product.delete({ where: { id } }); // images, variants, comments cascade
    await destroyAssets([
      ...product.images.map((i) => i.publicId),
      ...product.variants.flatMap((v) => v.images.map((i) => i.publicId)),
    ]);

    await logAction('DELETE_PRODUCT', id, req.user.id);
    return sendSuccess(res, {}, 'Product deleted.');
  } catch (err) {
    next(err);
  }
};

/** Parse the optional `views` multipart field: JSON array or comma-separated list. */
const parseViews = (raw) => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((v) => String(v).toUpperCase());
  } catch (_) {
    /* not JSON */
  }
  return String(raw)
    .split(',')
    .map((v) => v.trim().toUpperCase())
    .filter(Boolean);
};

const VALID_VIEWS = new Set(['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM', 'DETAIL', 'LIFESTYLE', 'OTHER']);

// POST /api/admin/products/:id/images  (multipart: images[] + optional thumbnail + optional views)
const uploadProductImages = async (req, res, next) => {
  const files = req.files?.images || [];
  const thumbFile = req.files?.thumbnail?.[0];
  const uploadedIds = [...files, ...(thumbFile ? [thumbFile] : [])].map((f) => f.filename);
  const fail = async (msg, code) => {
    await destroyAssets(uploadedIds);
    return sendError(res, msg, code);
  };

  try {
    const { id } = req.params;
    if (!isId(id)) return fail('Invalid product ID format.', 400);
    const product = await prisma.product.findUnique({ where: { id }, include: { images: imagesOrder } });
    if (!product) return fail('Product not found.', 404);

    if (files.length === 0 && !thumbFile) return fail('No valid image files provided (field name: images).', 400);

    const existing = product.images;
    const total = existing.length + files.length;
    if (total < MIN_PRODUCT_IMAGES) return fail(galleryError(total), 400);
    if (total > MAX_PRODUCT_IMAGES) {
      return fail(`Too many images: ${total}. A product can have at most ${MAX_PRODUCT_IMAGES}.`, 400);
    }

    const views = parseViews(req.body.views);
    const bad = views.find((v) => !VALID_VIEWS.has(v));
    if (bad) return fail(`Invalid view "${bad}". Use: ${[...VALID_VIEWS].join(', ')}.`, 400);

    const newImages = assignViews(
      files.map((f, i) => ({
        url: f.path, // Cloudinary secure URL
        publicId: f.filename, // Cloudinary public_id
        view: views[i] || null,
        format: detectFormat(f.mimetype),
        size: f.size || 0,
        position: existing.length + i,
      })),
      existing
    );

    const data = { images: { create: newImages } };
    if (thumbFile) data.thumbnail = thumbFile.path;
    else if (!product.thumbnail) data.thumbnail = buildThumbnailUrl((existing[0] || newImages[0]).url);

    const updatedProduct = await prisma.product.update({ where: { id }, data, include: productInclude });

    await logAction('UPLOAD_PRODUCT_IMAGES', id, req.user.id);
    return sendSuccess(res, { product: withGallery(updatedProduct) }, 'Images uploaded to Cloudinary.', 201);
  } catch (err) {
    await destroyAssets(uploadedIds);
    next(err);
  }
};

// PATCH /api/admin/products/:id/thumbnail  (multipart `thumbnail` file, or JSON { url } / { imageId })
const setProductThumbnail = async (req, res, next) => {
  try {
    const { id } = req.params;
    const product = isId(id) ? await prisma.product.findUnique({ where: { id } }) : null;
    if (!product) {
      if (req.file) await destroyAssets([req.file.filename]);
      return sendError(res, 'Product not found.', 404);
    }

    let thumbnail;
    if (req.file) {
      thumbnail = req.file.path;
    } else if (req.body?.imageId) {
      const img = await prisma.productImage.findFirst({ where: { id: String(req.body.imageId), productId: id } });
      if (!img) return sendError(res, 'Image not found on this product.', 404);
      thumbnail = buildThumbnailUrl(img.url);
    } else if (req.body?.url) {
      try {
        new URL(req.body.url);
      } catch (_) {
        return sendError(res, 'Invalid thumbnail URL.', 400);
      }
      thumbnail = req.body.url;
    } else {
      return sendError(res, 'Provide a thumbnail file, a url, or an imageId.', 400);
    }

    const updated = await prisma.product.update({ where: { id }, data: { thumbnail }, include: productInclude });
    await logAction('SET_PRODUCT_THUMBNAIL', id, req.user.id);
    return sendSuccess(res, { product: withGallery(updated) }, 'Thumbnail updated.');
  } catch (err) {
    next(err);
  }
};

// DELETE /api/admin/products/:id/images/:imageId
const deleteProductImage = async (req, res, next) => {
  try {
    const { id, imageId } = req.params;
    if (!isId(id) || !isId(imageId)) return sendError(res, 'Invalid ID format.', 400);

    const product = await prisma.product.findUnique({ where: { id }, include: { images: imagesOrder } });
    if (!product) return sendError(res, 'Product not found.', 404);

    const removed = product.images.find((i) => i.id === imageId);
    if (!removed) return sendError(res, 'Image not found.', 404);

    if (product.images.length - 1 < MIN_PRODUCT_IMAGES) {
      return sendError(
        res,
        `Cannot delete: a product must keep at least ${MIN_PRODUCT_IMAGES} images. Upload a replacement first.`,
        400
      );
    }

    const remaining = product.images.filter((i) => i.id !== imageId);
    const data = {};
    if (product.thumbnail === buildThumbnailUrl(removed.url) || product.thumbnail === removed.url) {
      data.thumbnail = buildThumbnailUrl(remaining[0].url);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: imageId } });
      return tx.product.update({ where: { id }, data, include: productInclude });
    });
    await destroyAssets([removed.publicId]);

    await logAction('DELETE_PRODUCT_IMAGE', id, req.user.id);
    return sendSuccess(res, { product: withGallery(updated) }, 'Image deleted.');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getProducts,
  getProduct,
  getProductsByCategory,
  createProduct,
  updateProduct,
  deleteProduct,
  uploadProductImages,
  setProductThumbnail,
  deleteProductImage,
};
