'use strict';

/** Error carrying an HTTP status for the global error handler. */
const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/**
 * Resolve the purchasable unit (variant or base product) and its price/stock.
 * `product` must be loaded with `variants`. If the product has variants, a variantId is required.
 */
const resolveUnit = (product, variantId) => {
  const variants = product.variants || [];
  if (variantId) {
    const v = variants.find((x) => x.id === variantId);
    if (!v) throw httpError(`Variant not found for product "${product.name}".`, 404);
    return { variantId: v.id, stock: v.stock, price: v.price || product.price, label: v.sku };
  }
  if (variants.length > 0) {
    throw httpError(`Product "${product.name}" has variants: variantId is required.`, 400);
  }
  return { variantId: null, stock: product.stock, price: product.price, label: product.name };
};

/**
 * Atomically deduct stock (conditional UPDATE ... WHERE stock >= qty) and bump orderCount.
 * Throws 400 if there is not enough stock. Safe under concurrent orders.
 */
const deductStock = async (tx, { productId, variantId, quantity, label }) => {
  const where = variantId
    ? { id: variantId, productId, stock: { gte: quantity } }
    : { id: productId, stock: { gte: quantity } };
  const model = variantId ? tx.variant : tx.product;
  const { count } = await model.updateMany({ where, data: { stock: { decrement: quantity } } });
  if (count === 0) throw httpError(`Insufficient stock for ${label || productId}.`, 400);
  await tx.product.update({ where: { id: productId }, data: { orderCount: { increment: quantity } } });
};

/** Put stock back (order cancelled). Missing variants (deleted since) are skipped. */
const restoreStock = async (tx, { productId, variantId, quantity }) => {
  if (variantId) {
    await tx.variant.updateMany({ where: { id: variantId }, data: { stock: { increment: quantity } } });
  } else {
    await tx.product.updateMany({ where: { id: productId }, data: { stock: { increment: quantity } } });
  }
  await tx.product.updateMany({
    where: { id: productId, orderCount: { gte: quantity } },
    data: { orderCount: { decrement: quantity } },
  });
};

module.exports = { httpError, resolveUnit, deductStock, restoreStock };
