'use strict';

const crypto = require('crypto');
const { httpError } = require('./stock');

const slugify = (name) => name
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 50) || 'shop';

/** A slug not used by another shop ("my-shop", else "my-shop-3fa1"). */
const uniqueSlug = async (db, name, excludeId) => {
  const base = slugify(name);
  for (let i = 0; i < 5; i++) {
    const slug = i === 0 ? base : `${base}-${crypto.randomBytes(2).toString('hex')}`;
    const taken = await db.shop.findFirst({ where: { slug, ...(excludeId && { id: { not: excludeId } }) } });
    if (!taken) return slug;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
};

/** Throws 409 if another shop already uses this name (case-insensitive). */
const assertShopNameFree = async (db, name, excludeId) => {
  const taken = await db.shop.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId && { id: { not: excludeId } }) },
    select: { id: true },
  });
  if (taken) throw httpError('That shop name is already taken.', 409);
};

/** Public fields of a shop shown alongside products and orders. */
const shopSummary = { select: { id: true, name: true, slug: true, logo: true } };

/**
 * Throws if the product cannot be bought: its shop is suspended, or the buyer owns the shop.
 * `product` must include `shop`.
 */
const assertPurchasable = (product, userId) => {
  if (product.shop && product.shop.status !== 'ACTIVE') {
    throw httpError(`"${product.name}" is not available right now.`, 400);
  }
  if (product.shop && product.shop.ownerId === userId) {
    throw httpError('You cannot buy products from your own shop.', 400);
  }
};

module.exports = { slugify, uniqueSlug, assertShopNameFree, shopSummary, assertPurchasable };
