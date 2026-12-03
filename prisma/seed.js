'use strict';

/**
 * Seeds a complete demo marketplace from prisma/data/catalog.json:
 * real products (names, brands, prices, descriptions, photos) in real categories,
 * seller shops, size/storage variants, customer reviews with reactions and seller replies,
 * and sample orders in every status with matching payments and stock.
 *
 * DESTRUCTIVE: removes all products, categories, orders, payments and audit logs first.
 * Accounts are kept (demo accounts are upserted), so it can be re-run.
 */
require('../src/config/env');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { detectFormat, assignViews } = require('../src/config/images');
const { slugify } = require('../src/utils/shops');

const prisma = new PrismaClient();
const isProd = process.env.NODE_ENV === 'production';
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'catalog.json'), 'utf8'));

// Deterministic randomness, so every run produces the same data.
let state = 20261203;
const rand = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const daysAgo = (d) => new Date(Date.now() - d * 86400e3 - Math.floor(rand() * 86400e3));
const money = (n) => +n.toFixed(2);

const emailFor = (name) => `${name.toLowerCase().normalize('NFKD').replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.')}@example.com`;

const CITIES = [
  { city: 'Kigali', country: 'Rwanda', line1: 'KG 7 Ave 12', phone: '+250 788 123 456' },
  { city: 'Nairobi', country: 'Kenya', line1: 'Kenyatta Ave 44', phone: '+254 712 345 678' },
  { city: 'Kampala', country: 'Uganda', line1: 'Plot 18 Kampala Rd', phone: '+256 772 456 789' },
  { city: 'Dar es Salaam', country: 'Tanzania', line1: 'Samora Ave 9', phone: '+255 754 567 890' },
  { city: 'Lagos', country: 'Nigeria', line1: '25 Adeola Odeku St', phone: '+234 803 678 9012' },
];

const upsertUser = (email, password, role) => prisma.user.upsert({
  where: { email },
  update: { role, emailVerified: true },
  create: { email, password, role, emailVerified: true, emailVerifiedAt: new Date() },
});

async function main() {
  console.log(`Seeding from prisma/data/catalog.json (${catalog.products.length} products)...`);

  // --- Accounts ---
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@admin.com';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'admin123';
  if (!process.env.SEED_ADMIN_EMAIL || !process.env.SEED_ADMIN_PASSWORD) {
    console.warn('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set. Using defaults: change them before going live!');
  }
  // Demo sellers/customers share one password. In production without SEED_DEMO_PASSWORD it is random (nobody can log in as them).
  const demoPassword = process.env.SEED_DEMO_PASSWORD || (isProd ? crypto.randomBytes(24).toString('base64url') : 'Demo@1234');
  const demoHash = await bcrypt.hash(demoPassword, 12);

  console.log('Clearing catalogue, orders, payments and logs...');
  await prisma.orderItem.deleteMany({});
  await prisma.order.deleteMany({}); // payments cascade
  await prisma.productImage.deleteMany({});
  await prisma.variant.deleteMany({});
  await prisma.product.deleteMany({}); // comments, replies, reactions cascade
  await prisma.category.deleteMany({});
  await prisma.log.deleteMany({});

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { password: await bcrypt.hash(adminPassword, 12), role: 'ADMIN', emailVerified: true },
    create: { email: adminEmail, password: await bcrypt.hash(adminPassword, 12), role: 'ADMIN', emailVerified: true, emailVerifiedAt: new Date() },
  });

  console.log('Seller accounts and shops...');
  const shops = {};
  for (const s of catalog.shops) {
    const owner = await upsertUser(s.email, demoHash, 'SELLER');
    const data = { name: s.name, slug: slugify(s.name), description: s.description, status: 'ACTIVE' };
    shops[s.key] = await prisma.shop.upsert({ where: { ownerId: owner.id }, update: data, create: { ...data, ownerId: owner.id } });
  }

  console.log('Customer accounts...');
  const reviewers = [...new Set(catalog.products.flatMap((p) => p.reviews.map((r) => r.reviewer)))];
  const customers = {};
  for (const name of reviewers) customers[name] = { name, ...(await upsertUser(emailFor(name), demoHash, 'USER')) };
  const customerList = Object.values(customers);

  console.log('Categories...');
  const categories = {};
  for (const c of catalog.categories) categories[c.name] = await prisma.category.create({ data: c });

  console.log('Products, images and variants...');
  const products = [];
  for (const p of catalog.products) {
    const images = assignViews(p.images.map((url, position) => ({
      url, publicId: null, format: detectFormat(url), size: 0, position,
    })));
    const hasVariants = p.variants.length > 0;
    products.push(await prisma.product.create({
      data: {
        name: p.name,
        description: p.description,
        brand: p.brand,
        categoryId: categories[p.category].id,
        shopId: p.shop ? shops[p.shop].id : null,
        price: p.price,
        // Products with variants are bought per variant, so their stock lives on the variants.
        stock: hasVariants ? 0 : p.stock,
        thumbnail: p.thumbnail,
        images: { create: images },
        variants: { create: p.variants.map((v) => ({ ...v, thumbnail: p.thumbnail })) },
        createdAt: daysAgo(120 + Math.floor(rand() * 60)),
      },
      include: { variants: true, shop: true },
    }));
  }

  console.log('Reviews, reactions and seller replies...');
  let reviewCount = 0;
  let replyCount = 0;
  for (const [i, p] of catalog.products.entries()) {
    const product = products[i];
    const replier = product.shop ? product.shop.ownerId : admin.id;
    for (const r of p.reviews) {
      const author = customers[r.reviewer];
      const comment = await prisma.comment.create({
        data: { content: r.comment, rating: r.rating, productId: product.id, userId: author.id, createdAt: daysAgo(Math.floor(rand() * 90)) },
      });
      reviewCount++;

      const voters = customerList.filter((c) => c.id !== author.id).sort(() => rand() - 0.5).slice(0, Math.floor(rand() * 6));
      if (voters.length) {
        await prisma.commentReaction.createMany({
          data: voters.map((v) => ({ commentId: comment.id, userId: v.id, type: rand() < (r.rating >= 4 ? 0.85 : 0.4) ? 'LIKE' : 'DISLIKE' })),
        });
      }
      if (r.rating <= 3 || rand() < 0.25) {
        await prisma.commentReply.create({
          data: {
            commentId: comment.id,
            userId: replier,
            content: r.rating <= 3
              ? 'Thank you for the honest feedback. Please contact us so we can make this right.'
              : 'Thank you for your review. We are glad you like it!',
          },
        });
        replyCount++;
      }
    }
  }

  console.log('Sample orders and payments...');
  // Status mix of a live store; each order's stock and sales counts are applied like a real purchase.
  const plan = [
    ...Array(12).fill('DELIVERED'), ...Array(5).fill('SHIPPED'), ...Array(5).fill('PAID'),
    ...Array(3).fill('PENDING'), ...Array(3).fill('CANCELLED'),
  ];
  const buyable = products.filter((p) => p.price < 1000); // keep cars and motorbikes out of everyday orders
  const counts = {};
  for (const [n, status] of plan.entries()) {
    const customer = pick(customerList);
    const place = pick(CITIES);
    const createdAt = daysAgo(status === 'PENDING' ? 0 : 3 + Math.floor(rand() * 60));

    const lines = [];
    for (const product of [...buyable].sort(() => rand() - 0.5).slice(0, 1 + Math.floor(rand() * 3))) {
      const quantity = 1 + Math.floor(rand() * 2);
      const variant = product.variants.length ? product.variants.find((v) => v.stock >= quantity) : null;
      if (product.variants.length && !variant) continue;
      if (!variant && product.stock < quantity) continue;
      lines.push({ product, variant, quantity, price: variant ? variant.price : product.price });
    }
    if (!lines.length) continue;

    const total = money(lines.reduce((t, l) => t + l.price * l.quantity, 0));
    const paid = ['DELIVERED', 'SHIPPED', 'PAID', 'CANCELLED'].includes(status);
    const order = await prisma.order.create({
      data: {
        userId: customer.id,
        status,
        total,
        createdAt,
        shippingAddress: { fullName: customer.name, phone: place.phone, line1: place.line1, city: place.city, country: place.country },
        expiresAt: status === 'PENDING' ? new Date(Date.now() + 30 * 60e3) : null,
        paidAt: paid ? new Date(createdAt.getTime() + 60e3) : null,
        cancelledAt: status === 'CANCELLED' ? new Date(createdAt.getTime() + 3600e3) : null,
        items: {
          create: lines.map((l) => ({
            productId: l.product.id, variantId: l.variant?.id ?? null, shopId: l.product.shopId, quantity: l.quantity, price: l.price,
          })),
        },
      },
    });

    const card = pick([{ cardBrand: 'visa', cardLast4: '4242' }, { cardBrand: 'mastercard', cardLast4: '4444' }]);
    const payment = (extra) => prisma.payment.create({
      data: {
        reference: `pay_${crypto.randomBytes(12).toString('hex')}`,
        orderId: order.id, userId: customer.id, amount: total, currency: process.env.PAYMENT_CURRENCY || 'USD',
        ...card, createdAt: new Date(createdAt.getTime() + 60e3), ...extra,
      },
    });
    if (status === 'PENDING') await payment({ status: 'FAILED', failureCode: 'card_declined', cardBrand: 'visa', cardLast4: '0002' });
    else if (status === 'CANCELLED') await payment({ status: 'REFUNDED', refundedAt: order.cancelledAt });
    else await payment({ status: 'SUCCEEDED' });

    // Reserved/sold stock leaves the shelf; cancelled orders gave theirs back.
    if (status !== 'CANCELLED') {
      for (const l of lines) {
        // Same rule as checkout (src/utils/stock.js): variant stock for variant products, product stock otherwise.
        if (l.variant) {
          await prisma.variant.update({ where: { id: l.variant.id }, data: { stock: { decrement: l.quantity } } });
          l.variant.stock -= l.quantity;
        } else {
          l.product.stock -= l.quantity;
        }
        await prisma.product.update({
          where: { id: l.product.id },
          data: { orderCount: { increment: l.quantity }, ...(!l.variant && { stock: { decrement: l.quantity } }) },
        });
      }
    }
    counts[status] = (counts[status] || 0) + 1;
    if (n === 0) console.log(`  e.g. ${status} order for ${customer.email}: ${lines.length} line(s), ${total}`);
  }

  console.log('\nSeeding finished.');
  console.log(`- Admin: ${adminEmail}`);
  console.log(`- ${catalog.shops.length} shops (sellers: ${catalog.shops.map((s) => s.email).join(', ')})`);
  console.log(`- ${customerList.length} customers (e.g. ${customerList[0].email})`);
  console.log(`- ${catalog.categories.length} categories, ${products.length} products, ${products.reduce((n, p) => n + p.variants.length, 0)} variants`);
  console.log(`- ${reviewCount} reviews, ${replyCount} seller replies`);
  console.log(`- Orders: ${Object.entries(counts).map(([s, c]) => `${c} ${s}`).join(', ')}`);
  if (!isProd || process.env.SEED_DEMO_PASSWORD) {
    console.log(`- Demo sellers and customers log in with password: ${isProd ? '(SEED_DEMO_PASSWORD)' : demoPassword}`);
  }
}

main()
  .catch((e) => {
    console.error('Seeding failed:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
