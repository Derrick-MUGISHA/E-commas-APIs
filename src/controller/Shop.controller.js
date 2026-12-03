'use strict';

const prisma = require('../config/db');
const { sendSuccess, sendError, sendPaginated } = require('../utils/response');
const { logAction } = require('../utils/logger');
const { isId } = require('../utils/ids');
const { withGallery } = require('../config/images');
const { uniqueSlug, assertShopNameFree } = require('../utils/shops');

const SOLD = ['PAID', 'SHIPPED', 'DELIVERED'];

const pageParams = (query, defLimit) => {
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || defLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

const publicShop = {
  id: true, name: true, slug: true, description: true, logo: true, createdAt: true,
  _count: { select: { products: true } },
};

const formatShop = ({ _count, ...shop }) => ({ ...shop, productCount: _count?.products ?? 0 });

// A shop is addressed by its id or its slug; only active shops are public.
const findPublicShop = (idOrSlug) => prisma.shop.findFirst({
  where: { status: 'ACTIVE', ...(isId(idOrSlug) ? { id: idOrSlug } : { slug: String(idOrSlug).toLowerCase() }) },
  select: publicShop,
});

const maskEmail = (email = '') => `${email.split('@')[0].slice(0, 2)}***`;

// --- Public ---

// GET /api/shops?search=&page=&limit=
const listShops = async (req, res, next) => {
  try {
    const { page, limit, skip } = pageParams(req.query, 12);
    const where = { status: 'ACTIVE' };
    if (req.query.search) where.name = { contains: String(req.query.search), mode: 'insensitive' };

    const [total, shops] = await Promise.all([
      prisma.shop.count({ where }),
      prisma.shop.findMany({ where, skip, take: limit, select: publicShop, orderBy: { createdAt: 'desc' } }),
    ]);
    return sendPaginated(res, shops.map(formatShop), total, page, limit);
  } catch (err) {
    next(err);
  }
};

// GET /api/shops/:idOrSlug
const getShop = async (req, res, next) => {
  try {
    const shop = await findPublicShop(req.params.idOrSlug);
    if (!shop) return sendError(res, 'Shop not found.', 404);
    return sendSuccess(res, { shop: formatShop(shop) }, 'Shop fetched.');
  } catch (err) {
    next(err);
  }
};

// GET /api/shops/:idOrSlug/products
const getShopProducts = async (req, res, next) => {
  try {
    const shop = await findPublicShop(req.params.idOrSlug);
    if (!shop) return sendError(res, 'Shop not found.', 404);
    const { page, limit, skip } = pageParams(req.query, 12);

    const where = { shopId: shop.id };
    const [total, products] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          category: { select: { id: true, name: true } },
          shop: { select: { id: true, name: true, slug: true, logo: true } },
          images: { orderBy: { position: 'asc' } },
          variants: { select: { id: true, color: true, size: true, sku: true, price: true, stock: true, thumbnail: true } },
        },
      }),
    ]);
    return sendPaginated(res, products.map(withGallery), total, page, limit);
  } catch (err) {
    next(err);
  }
};

// --- Seller ---

// POST /api/shops - a logged-in customer opens a shop and becomes a SELLER
const createShop = async (req, res, next) => {
  try {
    if (req.user.role === 'ADMIN') return sendError(res, 'Admins cannot own a shop.', 403);
    const existing = await prisma.shop.findUnique({ where: { ownerId: req.user.id }, select: { id: true } });
    if (existing) return sendError(res, 'You already have a shop.', 409);

    const { name, description, logo } = req.body;
    await assertShopNameFree(prisma, name);

    const shop = await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: req.user.id }, data: { role: 'SELLER' } });
      return tx.shop.create({
        data: { name, slug: await uniqueSlug(tx, name), description: description ?? null, logo: logo ?? null, ownerId: req.user.id },
        select: { id: true, name: true, slug: true, description: true, logo: true, status: true, createdAt: true },
      });
    });

    await logAction('CREATE_SHOP', shop.id, req.user.id);
    return sendSuccess(res, { shop }, 'Shop created. You can now add products.', 201);
  } catch (err) {
    next(err);
  }
};

// GET /api/shops/me - my shop with sales figures
const getMyShop = async (req, res, next) => {
  try {
    const shop = req.shop;
    const [productCount, soldItems, outOfStock] = await Promise.all([
      prisma.product.count({ where: { shopId: shop.id } }),
      prisma.orderItem.findMany({
        where: { shopId: shop.id, order: { status: { in: SOLD } } },
        select: { quantity: true, price: true, orderId: true },
      }),
      prisma.product.count({ where: { shopId: shop.id, stock: 0, variants: { none: {} } } }),
    ]);

    const stats = {
      productCount,
      outOfStockProducts: outOfStock,
      ordersSold: new Set(soldItems.map((i) => i.orderId)).size,
      unitsSold: soldItems.reduce((n, i) => n + i.quantity, 0),
      revenue: +soldItems.reduce((n, i) => n + i.price * i.quantity, 0).toFixed(2),
    };

    const { ownerId, ...info } = shop;
    return sendSuccess(res, { shop: info, stats }, 'Shop fetched.');
  } catch (err) {
    next(err);
  }
};

// PATCH /api/shops/me
const updateMyShop = async (req, res, next) => {
  try {
    const { name, description, logo } = req.body;
    const data = {};
    if (name !== undefined && name !== req.shop.name) {
      await assertShopNameFree(prisma, name, req.shop.id);
      data.name = name;
      data.slug = await uniqueSlug(prisma, name, req.shop.id);
    }
    if (description !== undefined) data.description = description;
    if (logo !== undefined) data.logo = logo;

    const shop = await prisma.shop.update({
      where: { id: req.shop.id },
      data,
      select: { id: true, name: true, slug: true, description: true, logo: true, status: true, updatedAt: true },
    });
    await logAction('UPDATE_SHOP', shop.id, req.user.id);
    return sendSuccess(res, { shop }, 'Shop updated.');
  } catch (err) {
    next(err);
  }
};

// GET /api/shops/me/orders?status= - orders containing my shop's items (only my lines are shown)
const getMyShopOrders = async (req, res, next) => {
  try {
    const { page, limit, skip } = pageParams(req.query, 20);
    const where = { status: { notIn: ['CART'] }, items: { some: { shopId: req.shop.id } } };
    if (req.query.status) {
      if (!['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'].includes(req.query.status)) {
        return sendError(res, 'Invalid status filter.', 400);
      }
      where.status = req.query.status;
    }

    const [total, rows] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { email: true } },
          items: {
            where: { shopId: req.shop.id },
            include: {
              product: { select: { id: true, name: true, thumbnail: true } },
              variant: { select: { id: true, color: true, size: true, sku: true } },
            },
          },
          _count: { select: { items: true } },
        },
      }),
    ]);

    const orders = rows.map((o) => ({
      id: o.id,
      status: o.status,
      createdAt: o.createdAt,
      paidAt: o.paidAt,
      buyer: maskEmail(o.user.email),
      // The address is only shared once the order is paid and needs shipping.
      shippingAddress: SOLD.includes(o.status) ? o.shippingAddress : null,
      // Sellers can update the status themselves only when every item in the order is theirs.
      onlyMyItems: o._count.items === o.items.length,
      items: o.items.map((i) => ({
        id: i.id, product: i.product, variant: i.variant, quantity: i.quantity, unitPrice: i.price,
        subtotal: +(i.price * i.quantity).toFixed(2),
      })),
      shopTotal: +o.items.reduce((n, i) => n + i.price * i.quantity, 0).toFixed(2),
    }));

    return sendPaginated(res, orders, total, page, limit);
  } catch (err) {
    next(err);
  }
};

// --- Admin ---

// PATCH /api/shops/:id/status { status: ACTIVE | SUSPENDED } - a suspended shop's products disappear from the store
const setShopStatus = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return sendError(res, 'Shop not found.', 404);
    const shop = await prisma.shop.update({
      where: { id: req.params.id },
      data: { status: req.body.status },
      select: { id: true, name: true, status: true },
    });
    await logAction(`SHOP_${req.body.status}`, shop.id, req.user.id);
    return sendSuccess(res, { shop }, `Shop ${req.body.status === 'ACTIVE' ? 'activated' : 'suspended'}.`);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listShops, getShop, getShopProducts, createShop, getMyShop, updateMyShop, getMyShopOrders, setShopStatus,
};
