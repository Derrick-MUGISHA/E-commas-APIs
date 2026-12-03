'use strict';

/**
 * End-to-end API test against a running server with a seeded database.
 *
 *   API_URL=http://localhost:3000 npm test
 *
 * The admin login comes from ADMIN_EMAIL / ADMIN_PASSWORD, or SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env.
 * Test accounts get random passwords generated per run.
 *
 * Skipped when API_URL is not set.
 */
const crypto = require('crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const API = process.env.API_URL;
const opts = { skip: API ? false : 'set API_URL to run the e2e tests' };

// `token` is a session (cookie jar) from login(); responses update it like a browser would.
const call = async (method, path, { body, token } = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && Object.keys(token).length && {
        Cookie: Object.entries(token).map(([k, v]) => `${k}=${v}`).join('; '),
      }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookies = res.headers.getSetCookie();
  if (token) {
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const [name, ...rest] = pair.split('=');
      const value = rest.join('=');
      if (!value || /expires=Thu, 01 Jan 1970/i.test(c)) delete token[name];
      else token[name] = value;
    }
  }
  return { status: res.status, body: await res.json().catch(() => null), setCookies };
};

const login = async (email, password) => {
  const jar = {};
  const r = await call('POST', '/api/auth/users/login', { token: jar, body: { email, password } });
  return r.status === 200 ? jar : undefined;
};

const img = (view, n) => ({ url: `https://res.cloudinary.com/demo/image/upload/sample.jpg?v=${n}`, view });
const FOUR_VIEWS = ['FRONT', 'BACK', 'LEFT', 'RIGHT'].map(img);

// Codes and reset tokens only ever leave the server by email, so tests plant known ones in the DB.
// Load .env first so codes are hashed with the same JWT_SECRET as the server.
if (API) require('../src/config/env');
const { hashOtp, hashToken } = require('../src/utils/jwt');

// No credentials in the source: the admin login comes from the environment, test users get random passwords.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || process.env.SEED_ADMIN_EMAIL || 'admin@admin.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD;
const newPassword = () => `Tp${crypto.randomBytes(9).toString('base64url')}7`; // letter + digit, 8+ chars
const PW = newPassword();
const PW_RESET = newPassword();
const PW_OTHER = newPassword();
const PW_FINAL = newPassword();
let prisma;
const db = () => (prisma ||= require('../src/config/db'));

const plantCode = async (email, code = '123456') => {
  const { id } = await db().user.findUnique({ where: { email } });
  await db().emailVerificationCode.create({
    data: { userId: id, codeHash: hashOtp(id, code), expiresAt: new Date(Date.now() + 60000) },
  });
  return code;
};

// Dummy cards: 4242... is paid, 4000 0000 0000 0002 is declined.
const cardOf = (number) => ({ number, expMonth: 12, expYear: new Date().getFullYear() + 2, cvc: '123' });
const CARD = cardOf('4242424242424242');
const DECLINED = cardOf('4000000000000002');

const ADDRESS = { fullName: 'Jane Doe', phone: '+250 788 000 000', line1: 'KG 7 Ave 12', city: 'Kigali', country: 'Rwanda' };

/** Registers, verifies with a planted code, and returns the signed-in cookie jar. */
const registerVerified = async (email, password, extra = {}) => {
  await call('POST', '/api/auth/users/register', { body: { email, password, ...extra } });
  const jar = {};
  await call('POST', '/api/auth/users/verify-email', { token: jar, body: { email, code: await plantCode(email) } });
  return jar;
};

let admin, user, categoryId, simpleProduct, variantProduct;

before(async () => {
  if (!API) return;
  admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  user = await registerVerified(`e2e_${Date.now()}@example.com`, PW);
});

after(async () => { if (prisma) await prisma.$disconnect(); });

test('health and docs', opts, async () => {
  const h = await call('GET', '/health');
  assert.equal(h.status, 200);
  assert.equal(h.body.database, 'ok');
  const docs = await fetch(API + '/api-docs/');
  assert.equal(docs.status, 200);
});

test('auth: admin and user tokens, profile, bad login', opts, async () => {
  assert.ok(admin, 'admin login failed: set ADMIN_EMAIL / ADMIN_PASSWORD (or SEED_ADMIN_* in .env)');
  assert.ok(user);
  const me = await call('GET', '/api/auth/users/me', { token: user });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.role, 'USER');
  assert.equal(me.body.data.user.shop, null, 'customers register without a shop');
  const bad = await call('POST', '/api/auth/users/login', { body: { email: ADMIN_EMAIL, password: 'wrong' } });
  assert.equal(bad.status, 401);
  const noTok = await call('GET', '/api/auth/users/me');
  assert.equal(noTok.status, 401);
});

test('categories: create (admin only), list, duplicate', opts, async () => {
  const name = `E2E_${Date.now()}`;
  const forbidden = await call('POST', '/api/categories', { token: user, body: { name } });
  assert.equal(forbidden.status, 403);
  const c = await call('POST', '/api/categories', { token: admin, body: { name, description: 'test' } });
  assert.equal(c.status, 201);
  categoryId = c.body.data.category.id;
  const dup = await call('POST', '/api/categories', { token: admin, body: { name } });
  assert.equal(dup.status, 409);
  const list = await call('GET', '/api/categories?limit=100');
  assert.ok(list.body.data.some((x) => x.id === categoryId));
});

test('products: gallery needs >= 4 views and gets a thumbnail', opts, async () => {
  const base = { name: 'E2E Simple', categoryId, price: 20, stock: 5 };

  const tooFew = await call('POST', '/api/admin/products', { token: admin, body: { ...base, images: FOUR_VIEWS.slice(0, 3) } });
  assert.equal(tooFew.status, 400);
  assert.match(tooFew.body.message, /at least 4/);

  const ok = await call('POST', '/api/admin/products', {
    token: admin,
    body: { ...base, images: [...FOUR_VIEWS, img(undefined, 5)] },
  });
  assert.equal(ok.status, 201);
  simpleProduct = ok.body.data.product;
  assert.equal(simpleProduct.imageCount, 5);
  assert.equal(simpleProduct.galleryComplete, true);
  assert.ok(simpleProduct.thumbnail.includes('c_fill'), 'thumbnail derived from first image');
  assert.deepEqual(
    simpleProduct.images.map((i) => i.view),
    ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP'] // unlabeled 5th image gets the next free view
  );

  const withVariants = await call('POST', '/api/admin/products', {
    token: admin,
    body: {
      name: 'E2E Variant',
      categoryId,
      price: 50,
      stock: 0,
      images: FOUR_VIEWS,
      thumbnail: 'https://res.cloudinary.com/demo/image/upload/w_400/sample.jpg',
      variants: [{ color: 'Red', size: 'M', sku: `E2E-RED-${Date.now()}`, price: 55, stock: 3 }],
    },
  });
  assert.equal(withVariants.status, 201);
  variantProduct = withVariants.body.data.product;
  assert.equal(variantProduct.thumbnail, 'https://res.cloudinary.com/demo/image/upload/w_400/sample.jpg');
  assert.equal(variantProduct.variants.length, 1);
});

test('products: public list/detail/search include thumbnail', opts, async () => {
  const list = await call('GET', `/api/public/products?categoryId=${categoryId}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.pagination.total, 2);
  assert.ok(list.body.data.every((p) => p.thumbnail && p.imageCount >= 4));

  const detail = await call('GET', `/api/public/products/${simpleProduct.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.product.images.length, 5);

  const search = await call('GET', '/api/public/products?search=e2e%20simple');
  assert.ok(search.body.data.some((p) => p.id === simpleProduct.id));

  // Open catalogue: no login, paginated, sortable.
  const page1 = await call('GET', `/api/public/products?categoryId=${categoryId}&limit=1&sort=price_asc`);
  assert.equal(page1.status, 200);
  assert.equal(page1.body.data.length, 1);
  assert.deepEqual(page1.body.pagination, { page: 1, limit: 1, total: 2, pages: 2, hasNextPage: true, hasPrevPage: false });
  const page2 = await call('GET', `/api/public/products?categoryId=${categoryId}&limit=1&page=2&sort=price_asc`);
  assert.equal(page2.body.pagination.hasNextPage, false);
  assert.ok(page1.body.data[0].price <= page2.body.data[0].price, 'sorted by price across pages');
  assert.notEqual(page1.body.data[0].id, page2.body.data[0].id);
  assert.equal((await call('GET', '/api/public/products?sort=random')).status, 400);
  const inStock = await call('GET', `/api/public/products?categoryId=${categoryId}&inStock=true`);
  assert.equal(inStock.body.pagination.total, 2);

  assert.equal((await call('GET', '/api/public/products/not-an-id')).status, 400);
});

test('products: image delete keeps the minimum, thumbnail can be changed', opts, async () => {
  const first = simpleProduct.images[0];
  const del = await call('DELETE', `/api/admin/products/${simpleProduct.id}/images/${first.id}`, { token: admin });
  assert.equal(del.status, 200);
  assert.equal(del.body.data.product.imageCount, 4);
  assert.notEqual(del.body.data.product.thumbnail, simpleProduct.thumbnail, 'thumbnail moved off the deleted image');

  const next = del.body.data.product.images[0];
  const refused = await call('DELETE', `/api/admin/products/${simpleProduct.id}/images/${next.id}`, { token: admin });
  assert.equal(refused.status, 400);

  const thumb = await call('PATCH', `/api/admin/products/${simpleProduct.id}/thumbnail`, {
    token: admin,
    body: { imageId: del.body.data.product.images[2].id },
  });
  assert.equal(thumb.status, 200);
  assert.ok(thumb.body.data.product.thumbnail.includes(del.body.data.product.images[2].url.split('/upload/')[1]));
});

test('orders: direct buy deducts stock; insufficient stock is 400', opts, async () => {
  const tooMany = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: simpleProduct.id, quantity: 99, shippingAddress: ADDRESS, card: CARD } });
  assert.equal(tooMany.status, 400);

  const buy = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: simpleProduct.id, quantity: 2, shippingAddress: ADDRESS, card: CARD } });
  assert.equal(buy.status, 201);
  assert.equal(buy.body.data.order.total, 40);

  const p = await call('GET', `/api/public/products/${simpleProduct.id}`);
  assert.equal(p.body.data.product.stock, 3);
  assert.equal(p.body.data.product.orderCount, 2);

  const needsVariant = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: variantProduct.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } });
  assert.equal(needsVariant.status, 400);

  const adminBuy = await call('POST', '/api/auth/orders/buy', { token: admin, body: { productId: simpleProduct.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } });
  assert.equal(adminBuy.status, 403);
});

test('cart -> checkout -> cancel restocks', opts, async () => {
  const variantId = variantProduct.variants[0].id;
  let r = await call('POST', '/api/auth/cart/items', { token: user, body: { productId: variantProduct.id, variantId, quantity: 2 } });
  assert.equal(r.status, 200);
  r = await call('POST', '/api/auth/cart/items', { token: user, body: { productId: simpleProduct.id, quantity: 1 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.cart.itemCount, 3);
  assert.equal(r.body.data.cart.total, 55 * 2 + 20);
  assert.ok(r.body.data.cart.items.every((i) => i.thumbnail));

  const over = await call('POST', '/api/auth/cart/items', { token: user, body: { productId: variantProduct.id, variantId, quantity: 5 } });
  assert.equal(over.status, 400);

  const item = r.body.data.cart.items.find((i) => i.productId === simpleProduct.id);
  r = await call('PATCH', `/api/auth/cart/items/${item.id}`, { token: user, body: { quantity: 3 } });
  assert.equal(r.status, 200);
  r = await call('DELETE', `/api/auth/cart/items/${item.id}`, { token: user });
  assert.equal(r.body.data.cart.itemCount, 2);

  const noAddress = await call('POST', '/api/auth/orders', { token: user, body: {} });
  assert.equal(noAddress.status, 422, 'checkout needs a shipping address');
  const noCard = await call('POST', '/api/auth/orders', { token: user, body: { shippingAddress: ADDRESS } });
  assert.equal(noCard.status, 422, 'paying is part of the purchase');
  const order = await call('POST', '/api/auth/orders', { token: user, body: { shippingAddress: ADDRESS, card: CARD } });
  assert.equal(order.status, 201);
  assert.equal(order.body.data.paid, true);
  assert.equal(order.body.data.order.status, 'PAID');
  assert.equal(order.body.data.order.payments[0].status, 'SUCCEEDED');
  assert.equal(order.body.data.order.total, 110);

  const empty = await call('POST', '/api/auth/orders', { token: user, body: { shippingAddress: ADDRESS, card: CARD } });
  assert.equal(empty.status, 400);

  let v = await call('GET', `/api/public/products/${variantProduct.id}/variants/${variantId}`);
  assert.equal(v.body.data.variant.stock, 1);

  const mine = await call('GET', '/api/auth/orders', { token: user });
  assert.equal(mine.body.pagination.total, 2);

  const forbidden = await call('PATCH', `/api/auth/orders/${order.body.data.order.id}/status`, { token: user, body: { status: 'PAID' } });
  assert.equal(forbidden.status, 403);
  const cancel = await call('PATCH', `/api/auth/orders/${order.body.data.order.id}/status`, { token: admin, body: { status: 'CANCELLED' } });
  assert.equal(cancel.status, 200);
  v = await call('GET', `/api/public/products/${variantProduct.id}/variants/${variantId}`);
  assert.equal(v.body.data.variant.stock, 3);

  const all = await call('GET', '/api/auth/orders/admin/all?status=CANCELLED', { token: admin });
  assert.ok(all.body.data.some((o) => o.id === order.body.data.order.id));
});

test('comments: post, react toggle, reply, list with rating', opts, async () => {
  const c = await call('POST', '/api/public/comments', { token: user, body: { productId: simpleProduct.id, content: 'Great', rating: 4 } });
  assert.equal(c.status, 201);
  const id = c.body.data.comment.id;

  let r = await call('POST', `/api/public/comments/${id}/react`, { token: user, body: { type: 'LIKE' } });
  assert.equal(r.body.data.likes, 1);
  r = await call('POST', `/api/public/comments/${id}/react`, { token: user, body: { type: 'LIKE' } });
  assert.equal(r.body.data.likes, 0, 'same reaction toggles off');

  r = await call('POST', `/api/public/comments/${id}/replies`, { token: admin, body: { content: 'Thanks' } });
  assert.equal(r.status, 201);

  const list = await call('GET', `/api/public/comments?productId=${simpleProduct.id}`);
  assert.equal(list.body.data.total, 1);
  assert.equal(list.body.data.comments[0].replies.length, 1);
  assert.ok(!JSON.stringify(list.body).includes('@'), 'public comments never expose emails');
  assert.ok(!('reactions' in list.body.data.comments[0]), 'who reacted stays private');

  const p = await call('GET', `/api/public/products/${simpleProduct.id}`);
  assert.equal(p.body.data.product.avgRating, '4.0');
});

test('marketplace: shops at registration, seller ownership, users admin, dummy payment, stock', opts, async () => {
  const ts = Date.now();
  const card = (number) => ({ card: { number, expMonth: 12, expYear: new Date().getFullYear() + 2, cvc: '123' } });
  const stockOf = async (id) => (await call('GET', `/api/public/products/${id}`)).body.data?.product?.stock;

  // --- Shops created at registration ---
  const noShop = await call('POST', '/api/auth/users/register', { body: { email: `s0_${ts}@example.com`, password: PW, role: 'SELLER' } });
  assert.equal(noShop.status, 422, 'a seller must name their shop');
  const shopName = `Shop ${ts}`;
  const seller = await registerVerified(`s1_${ts}@example.com`, PW, { role: 'SELLER', shopName, shopDescription: 'Hand-made goods' });
  const me = await call('GET', '/api/auth/users/me', { token: seller });
  assert.equal(me.body.data.user.role, 'SELLER');
  assert.equal(me.body.data.user.shop.name, shopName);
  const dupShop = await call('POST', '/api/auth/users/register', { body: { email: `s2_${ts}@example.com`, password: PW, role: 'SELLER', shopName: shopName.toUpperCase() } });
  assert.equal(dupShop.status, 409, 'shop names are unique');
  const rival = await registerVerified(`s3_${ts}@example.com`, PW, { role: 'SELLER', shopName: `Rival ${ts}` });

  const myShop = await call('GET', '/api/shops/me', { token: seller });
  assert.equal(myShop.status, 200);
  assert.deepEqual(myShop.body.data.stats, { productCount: 0, outOfStockProducts: 0, ordersSold: 0, unitsSold: 0, revenue: 0 });
  const slug = myShop.body.data.shop.slug;

  // An existing customer can open a shop later and becomes a SELLER.
  const later = await registerVerified(`s4_${ts}@example.com`, PW);
  const opened = await call('POST', '/api/shops', { token: later, body: { name: `Later ${ts}` } });
  assert.equal(opened.status, 201);
  assert.equal((await call('GET', '/api/auth/users/me', { token: later })).body.data.user.role, 'SELLER');
  assert.equal((await call('POST', '/api/shops', { token: later, body: { name: `Again ${ts}` } })).status, 409);

  // --- Sellers manage only their own products ---
  const created = await call('POST', '/api/admin/products', {
    token: seller,
    body: { name: `Basket ${ts}`, categoryId, price: 10, stock: 3, images: FOUR_VIEWS },
  });
  assert.equal(created.status, 201);
  const product = created.body.data.product;
  assert.equal(product.shop.name, shopName);
  assert.equal((await call('PATCH', `/api/admin/products/${simpleProduct.id}`, { token: seller, body: { price: 1 } })).status, 403, 'not their product');
  assert.equal((await call('PATCH', `/api/admin/products/${product.id}`, { token: rival, body: { price: 1 } })).status, 403, 'other seller');
  assert.equal((await call('POST', `/api/public/products/${simpleProduct.id}/variants`, {
    token: seller, body: { color: 'Red', sku: `X-${ts}`, price: 1, stock: 1 },
  })).status, 403, 'variants of other shops are protected too');
  assert.equal((await call('PATCH', `/api/admin/products/${product.id}`, { token: seller, body: { description: 'Woven' } })).status, 200);
  assert.equal((await call('POST', '/api/admin/products', { token: user, body: { name: 'x', categoryId, price: 1, stock: 1 } })).status, 403);

  // --- Public storefront ---
  const shops = await call('GET', `/api/shops?search=${encodeURIComponent(shopName)}`);
  assert.equal(shops.body.data[0].productCount, 1);
  assert.equal((await call('GET', `/api/shops/${slug}`)).body.data.shop.name, shopName);
  assert.equal((await call('GET', `/api/shops/${slug}/products`)).body.data.length, 1);
  const filtered = await call('GET', `/api/public/products?shopId=${product.shopId}`);
  assert.equal(filtered.body.data.length, 1);

  // Search covers shop and category names too; `q` is an alias of `search`.
  const byShop = await call('GET', `/api/public/products?search=${encodeURIComponent(shopName)}`);
  assert.deepEqual(byShop.body.data.map((p) => p.id), [product.id]);
  const catName = (await call('GET', `/api/public/products/${product.id}`)).body.data.product.category.name;
  const byCategory = await call('GET', `/api/public/products?q=${encodeURIComponent(catName)}`);
  assert.ok(byCategory.body.data.some((p) => p.id === product.id));
  assert.equal((await call('GET', `/api/public/products?q=no-such-thing-${ts}`)).body.pagination.total, 0);

  // --- Checkout reserves stock ---
  assert.equal((await call('POST', '/api/auth/orders/buy', { token: seller, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } })).status, 400, 'no buying from your own shop');
  assert.equal((await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, card: CARD } })).status, 422, 'address required');
  const badCard = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: cardOf('4242424242424241') } });
  assert.equal(badCard.status, 422, 'invalid card number');
  assert.equal(await stockOf(product.id), 3, 'nothing reserved for an invalid card');

  // --- Pay at purchase: declined card keeps the order reserved for a retry ---
  const declined = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 2, shippingAddress: ADDRESS, card: cardOf('4000 0000 0000 0002') } });
  assert.equal(declined.status, 402);
  assert.equal(declined.body.code, 'card_declined');
  assert.equal(declined.body.data.paid, false);
  assert.ok(declined.body.data.expiresAt, 'reserved until a deadline');
  const o1 = { id: declined.body.data.orderId };
  assert.equal(await stockOf(product.id), 1, 'stock reserved at purchase');
  assert.equal((await call('POST', `/api/auth/orders/${o1.id}/pay`, { token: user, body: card('4242424242424241') })).status, 422, 'bad card number');
  assert.equal((await call('POST', `/api/auth/orders/${o1.id}/pay`, { token: rival, body: card('4242424242424242') })).status, 404, "can't pay someone else's order");
  const paid = await call('POST', `/api/auth/orders/${o1.id}/pay`, { token: user, body: card('4242 4242 4242 4242') });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.data.paid, true);
  assert.equal(paid.body.data.payment.status, 'SUCCEEDED');
  assert.equal(paid.body.data.payment.cardLast4, '4242');
  assert.equal(paid.body.data.payment.amount, 20);
  assert.equal((await call('POST', `/api/auth/orders/${o1.id}/pay`, { token: user, body: card('4242424242424242') })).status, 409, 'no double charge');
  const o1Full = await call('GET', `/api/auth/orders/${o1.id}`, { token: user });
  assert.equal(o1Full.body.data.order.status, 'PAID');
  assert.equal(o1Full.body.data.order.payments.length, 2);
  assert.ok(!JSON.stringify(o1Full.body).includes('4242424242424242'), 'full card number never stored or returned');
  assert.equal(await stockOf(product.id), 1, 'paid order keeps its stock');

  // --- Seller fulfils the order ---
  const sales = await call('GET', '/api/shops/me/orders?status=PAID', { token: seller });
  const sale = sales.body.data.find((o) => o.id === o1.id);
  assert.ok(sale.shippingAddress.city, 'seller sees where to ship once paid');
  assert.ok(sale.buyer.endsWith('***') && !sale.buyer.includes('@'));
  assert.equal(sale.shopTotal, 20);
  assert.equal((await call('PATCH', `/api/auth/orders/${o1.id}/status`, { token: rival, body: { status: 'SHIPPED' } })).status, 404);
  assert.equal((await call('PATCH', `/api/auth/orders/${o1.id}/status`, { token: seller, body: { status: 'DELIVERED' } })).status, 409, 'must ship first');
  assert.equal((await call('PATCH', `/api/auth/orders/${o1.id}/status`, { token: seller, body: { status: 'SHIPPED' } })).status, 200);
  assert.equal((await call('POST', `/api/auth/orders/${o1.id}/cancel`, { token: user })).status, 409, 'too late to cancel');
  assert.equal((await call('PATCH', `/api/auth/orders/${o1.id}/status`, { token: seller, body: { status: 'DELIVERED' } })).status, 200);

  // --- Out of stock, then cancel a paid order: refund + restock ---
  const bought = await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } });
  assert.equal(bought.status, 201);
  assert.equal(bought.body.data.order.status, 'PAID', 'paid in the same request');
  const o2 = bought.body.data.order;
  assert.equal(await stockOf(product.id), 0);
  assert.equal((await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } })).status, 400, 'sold out');
  const cancelled = await call('POST', `/api/auth/orders/${o2.id}/cancel`, { token: user });
  assert.deepEqual(cancelled.body.data, { cancelled: true, refunded: true });
  assert.equal(await stockOf(product.id), 1, 'cancel restocks');
  const o2Full = await call('GET', `/api/auth/orders/${o2.id}`, { token: user });
  assert.equal(o2Full.body.data.order.payments[0].status, 'REFUNDED');

  // --- Unpaid orders expire and release stock ---
  const o3 = { id: (await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: DECLINED } })).body.data.orderId };
  await db().order.update({ where: { id: o3.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call('POST', `/api/auth/orders/${o3.id}/pay`, { token: user, body: card('4242424242424242') })).status, 409, 'expired');
  assert.equal(await stockOf(product.id), 1, 'expired order released its stock');
  const o4 = { id: (await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: DECLINED } })).body.data.orderId };
  await db().order.update({ where: { id: o4.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const { expireUnpaidOrders } = require('../src/utils/orders');
  assert.ok((await expireUnpaidOrders()) >= 1, 'background job cancels expired orders');
  assert.equal((await call('GET', `/api/auth/orders/${o4.id}`, { token: user })).body.data.order.status, 'CANCELLED');
  assert.equal(await stockOf(product.id), 1);

  // Only the delivered order counts as revenue.
  const stats = (await call('GET', '/api/shops/me', { token: seller })).body.data.stats;
  assert.deepEqual(stats, { productCount: 1, outOfStockProducts: 0, ordersSold: 1, unitsSold: 2, revenue: 20 });

  // --- Admin: users ---
  assert.equal((await call('GET', '/api/admin/users', { token: user })).status, 403);
  const sellers = await call('GET', `/api/admin/users?role=SELLER&search=s1_${ts}`, { token: admin });
  assert.equal(sellers.status, 200);
  const sellerRow = sellers.body.data[0];
  assert.equal(sellerRow.shop.name, shopName);
  assert.ok(!JSON.stringify(sellers.body).includes('password'), 'no password hashes');
  const detail = await call('GET', `/api/admin/users/${sellerRow.id}`, { token: admin });
  assert.equal(detail.body.data.user.email, `s1_${ts}@example.com`);
  assert.equal((await call('PATCH', `/api/admin/users/${sellerRow.id}/role`, { token: admin, body: { role: 'USER' } })).status, 409, 'shop owner');
  const adminId = (await call('GET', '/api/auth/users/me', { token: admin })).body.data.user.id;
  assert.equal((await call('PATCH', `/api/admin/users/${adminId}/role`, { token: admin, body: { role: 'USER' } })).status, 400, 'not yourself');

  // --- Admin: suspending a shop hides it and blocks sales ---
  assert.equal((await call('PATCH', `/api/shops/${product.shopId}/status`, { token: seller, body: { status: 'SUSPENDED' } })).status, 403);
  assert.equal((await call('PATCH', `/api/shops/${product.shopId}/status`, { token: admin, body: { status: 'SUSPENDED' } })).status, 200);
  assert.equal((await call('GET', `/api/public/products/${product.id}`)).status, 404);
  assert.equal((await call('GET', `/api/shops/${slug}`)).status, 404);
  assert.equal((await call('POST', '/api/auth/orders/buy', { token: user, body: { productId: product.id, quantity: 1, shippingAddress: ADDRESS, card: CARD } })).status, 400);
  assert.equal((await call('PATCH', `/api/admin/products/${product.id}`, { token: seller, body: { price: 12 } })).status, 403);
  assert.equal((await call('PATCH', `/api/shops/${product.shopId}/status`, { token: admin, body: { status: 'ACTIVE' } })).status, 200);
  assert.equal(await stockOf(product.id), 1);
});

test('auth flow: cookies, refresh rotation, reuse detection, logout, reset, change password', opts, async () => {
  const email = `auth_${Date.now()}@example.com`;
  const jar = {};
  const reg = await call('POST', '/api/auth/users/register', { token: jar, body: { email, password: PW } });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body.data, { verificationRequired: true }, 'only a confirmation flag in the body');
  assert.ok(!jar.access_token, 'no session before the email is verified');

  // Registering a taken email gives the identical answer.
  const again = await call('POST', '/api/auth/users/register', { body: { email: ADMIN_EMAIL, password: PW } });
  assert.equal(again.status, 201);
  assert.equal(again.body.message, reg.body.message);

  // Unverified login is refused with a signal (and a new code is emailed).
  const early = await call('POST', '/api/auth/users/login', { body: { email, password: PW } });
  assert.equal(early.status, 403);
  assert.equal(early.body.code, 'EMAIL_NOT_VERIFIED');
  assert.deepEqual(early.body.data, { verificationRequired: true });

  // Wrong code, malformed code, then the right code pasted with spaces / dashes / newline.
  const wrongCode = await call('POST', '/api/auth/users/verify-email', { body: { email, code: '000000' } });
  assert.equal(wrongCode.status, 400);
  assert.equal((await call('POST', '/api/auth/users/verify-email', { body: { email, code: '12ab' } })).status, 422);
  // After 5 wrong guesses a code is dead, even if the right one comes next.
  await plantCode(email, '777777');
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/users/verify-email', { body: { email, code: '111111' } });
  assert.equal((await call('POST', '/api/auth/users/verify-email', { body: { email, code: '777777' } })).status, 400);

  await plantCode(email, '482915');
  const ver = await call('POST', '/api/auth/users/verify-email', { token: jar, body: { email, code: ' 482-915\n' } });
  assert.equal(ver.status, 200);
  assert.deepEqual(ver.body.data, { verified: true, authenticated: true });
  assert.ok(jar.access_token && jar.refresh_token, 'verify sets both cookies');
  for (const c of ver.setCookies) assert.match(c, /HttpOnly/i);
  assert.match(ver.setCookies.find((c) => c.startsWith('refresh_token=')), /Path=\/api\/auth\/users/);
  assert.equal((await call('POST', '/api/auth/users/verify-email', { body: { email, code: '482915' } })).status, 400, 'single use');

  const me = await call('GET', '/api/auth/users/me', { token: jar });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.emailVerified, true);
  const resend = await call('POST', '/api/auth/users/resend-verification', { body: { email } });
  assert.deepEqual(resend.body.data, { requested: true });
  const weak = await call('POST', '/api/auth/users/register', { body: { email: `w${email}`, password: 'short' } });
  assert.equal(weak.status, 422);

  // Refresh rotates the token; replaying the old one revokes the whole session family.
  const oldRefresh = jar.refresh_token;
  const r1 = await call('POST', '/api/auth/users/refresh', { token: jar });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.body.data, { authenticated: true });
  assert.notEqual(jar.refresh_token, oldRefresh);
  const replay = await call('POST', '/api/auth/users/refresh', { token: { refresh_token: oldRefresh } });
  assert.equal(replay.status, 401);
  assert.equal((await call('POST', '/api/auth/users/refresh', { token: { ...jar } })).status, 401, 'family revoked');

  // Logout revokes this device's refresh token and clears cookies.
  const dev = await login(email, PW);
  const devRefresh = dev.refresh_token;
  const out = await call('POST', '/api/auth/users/logout', { token: dev });
  assert.deepEqual(out.body.data, { loggedOut: true });
  assert.ok(!dev.access_token && !dev.refresh_token, 'cookies cleared');
  assert.equal((await call('POST', '/api/auth/users/refresh', { token: { refresh_token: devRefresh } })).status, 401);

  // Bearer header still works for non-browser clients; logout-all kills issued access tokens.
  const a = await login(email, PW);
  const b = await login(email, PW);
  const bearerOnly = await fetch(`${API}/api/auth/users/me`, { headers: { Authorization: `Bearer ${b.access_token}` } });
  assert.equal(bearerOnly.status, 401, 'tokens are only accepted from the cookie');
  const sessions = (await call('GET', '/api/auth/users/sessions', { token: a })).body.data.sessions;
  assert.ok(sessions.length >= 2);
  assert.ok(!('ip' in sessions[0]));
  assert.equal((await call('POST', '/api/auth/users/logout-all', { token: a })).status, 200);
  const revoked = await call('GET', '/api/auth/users/me', { token: { ...b } });
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.code, 'TOKEN_REVOKED');
  assert.equal((await call('POST', '/api/auth/users/refresh', { token: b })).status, 401);

  // Forgot / reset password (token is single-use and signs everyone out).
  const c = await login(email, PW);
  const unknown = await call('POST', '/api/auth/users/forgot-password', { body: { email: `nobody_${email}` } });
  assert.equal(unknown.status, 200);
  const fp = await call('POST', '/api/auth/users/forgot-password', { body: { email } });
  assert.equal(fp.status, 200);
  assert.deepEqual(fp.body, unknown.body, 'same answer for unknown emails');
  assert.deepEqual(fp.body.data, { requested: true }, 'only a flag: the reset token is never in the response');
  // The real token only goes out by email, so plant a known one in the database.
  const resetToken = `e2e-reset-${Date.now()}`;
  const { id: userId } = await db().user.findUnique({ where: { email } });
  await db().passwordResetToken.create({
    data: { tokenHash: hashToken(resetToken), userId, expiresAt: new Date(Date.now() + 60000) },
  });
  assert.equal((await call('POST', '/api/auth/users/reset-password', { body: { token: resetToken, password: PW_RESET } })).status, 200);
  assert.equal((await call('POST', '/api/auth/users/reset-password', { body: { token: resetToken, password: PW_OTHER } })).status, 400);
  assert.equal((await call('GET', '/api/auth/users/me', { token: c })).status, 401);
  assert.equal(await login(email, PW), undefined);

  // Change password keeps this device signed in and signs the others out.
  const d = await login(email, PW_RESET);
  const e = await login(email, PW_RESET);
  const wrong = await call('POST', '/api/auth/users/change-password', { token: d, body: { currentPassword: 'nope', newPassword: PW_FINAL } });
  assert.equal(wrong.status, 400);
  assert.equal((await call('POST', '/api/auth/users/change-password', { token: d, body: { currentPassword: PW_RESET, newPassword: PW_FINAL } })).status, 200);
  assert.equal((await call('GET', '/api/auth/users/me', { token: d })).status, 200);
  assert.equal((await call('GET', '/api/auth/users/me', { token: e })).status, 401);
  assert.ok(await login(email, PW_FINAL));
});

test('validation and safety: 422 on bad body, 409 on deleting ordered product, 404 route', opts, async () => {
  const bad = await call('POST', '/api/admin/products', { token: admin, body: { name: '' } });
  assert.equal(bad.status, 422);
  assert.ok(bad.body.errors.length > 0);

  const ordered = await call('DELETE', `/api/admin/products/${simpleProduct.id}`, { token: admin });
  assert.equal(ordered.status, 409);

  const catInUse = await call('DELETE', `/api/categories/${categoryId}`, { token: admin });
  assert.equal(catInUse.status, 400);

  assert.equal((await call('GET', '/nope')).status, 404);
});
