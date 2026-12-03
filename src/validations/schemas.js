'use strict';

const { z } = require('zod');
const { IMAGE_VIEWS, IMAGE_FORMATS, MAX_PRODUCT_IMAGES } = require('../config/images');

const { UUID } = require('../utils/ids');

const id = (msg) => z.string().regex(UUID, msg);

const imageSchema = z.object({
  url: z.string().url('Invalid image URL.'),
  view: z.string().toUpperCase().pipe(z.enum(IMAGE_VIEWS)).optional(),
  format: z.string().toUpperCase().pipe(z.enum(IMAGE_FORMATS)).optional(),
  size: z.coerce.number().int().nonnegative().optional(),
  publicId: z.string().optional()
});

// --- Auth ---

// bcrypt only uses the first 72 bytes, so cap the length there.
const passwordRule = z.string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be at most 72 characters.')
  .regex(/[A-Za-z]/, 'Password must contain a letter.')
  .regex(/\d/, 'Password must contain a number.');

const email = z.string().trim().toLowerCase().email('Valid email is required.');

// --- Shop ---

const shopName = z.string().trim().min(2, 'Shop name must be at least 2 characters.').max(60, 'Shop name must be at most 60 characters.');
const shopDescription = z.string().trim().max(1000, 'Description must be at most 1000 characters.');

const shopCreateSchema = z.object({
  name: shopName,
  description: shopDescription.optional(),
  logo: z.string().url('Invalid logo URL.').optional()
});

const shopUpdateSchema = shopCreateSchema.partial();

const shopStatusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });

// Sellers open their shop in the same request: role SELLER requires shopName.
const registerSchema = z.object({
  email,
  password: passwordRule,
  role: z.enum(['USER', 'SELLER']).optional(),
  shopName: shopName.optional(),
  shopDescription: shopDescription.optional()
}).refine((d) => d.role !== 'SELLER' || d.shopName, {
  path: ['shopName'],
  message: 'shopName is required to register as a SELLER.'
});

// --- Users (admin) ---

const userRoleSchema = z.object({ role: z.enum(['USER', 'SELLER', 'ADMIN']) });

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required.')
});

const forgotPasswordSchema = z.object({ email });

// Accepts a pasted code like " 123 456 " or "123-456": everything but digits is dropped.
const otpCode = z.string()
  .transform((v) => v.replace(/\D/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.'));

const verifyEmailSchema = z.object({ email, code: otpCode });

const resendVerificationSchema = z.object({ email });

const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Reset token is required.'),
  password: passwordRule
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: passwordRule
}).refine((d) => d.currentPassword !== d.newPassword, {
  path: ['newPassword'],
  message: 'New password must be different from the current one.'
});

// --- Product ---

const productSchema = z.object({
  name: z.string().min(1, 'Name is required.'),
  description: z.string().optional(),
  categoryId: id('Invalid Category ID.'),
  brand: z.string().optional(),
  price: z.coerce.number().nonnegative('Price must be a positive number.'),
  stock: z.coerce.number().int().nonnegative('Stock must be a non-negative integer.'),
  variants: z.array(z.object({
    id: z.string().optional(),
    color: z.string().min(1),
    size: z.string().optional(),
    sku: z.string().min(1),
    price: z.coerce.number().nonnegative(),
    stock: z.coerce.number().int().nonnegative(),
    images: z.array(imageSchema).optional(),
    thumbnail: z.string().url().optional()
  })).optional(),
  // Gallery views; the minimum (4) is enforced in the controller with a clearer message
  images: z.array(imageSchema).max(MAX_PRODUCT_IMAGES, `At most ${MAX_PRODUCT_IMAGES} images.`).optional(),
  thumbnail: z.string().url('Invalid thumbnail URL.').optional(),
  // Admin only: put the product in a shop. Sellers always create in their own shop.
  shopId: id('Invalid Shop ID.').optional()
});

const productUpdateSchema = productSchema.partial();

const variantSchema = z.object({
  color: z.string().min(1, 'Color is required.'),
  size: z.string().optional(),
  sku: z.string().min(1, 'SKU is required.'),
  price: z.coerce.number().nonnegative('Price must be positive.'),
  stock: z.coerce.number().int().nonnegative('Stock must be non-negative.'),
  images: z.array(imageSchema).max(MAX_PRODUCT_IMAGES).optional(),
  thumbnail: z.string().url('Invalid thumbnail URL.').optional()
});

const variantUpdateSchema = variantSchema.partial();

// --- Order ---

const text = (label, max = 120) => z.string().trim().min(1, `${label} is required.`).max(max);

const shippingAddressSchema = z.object({
  fullName: text('Full name'),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Valid phone number is required.'),
  line1: text('Address line 1', 200),
  line2: z.string().trim().max(200).optional(),
  city: text('City'),
  state: z.string().trim().max(120).optional(),
  postalCode: z.string().trim().max(20).optional(),
  country: text('Country', 60)
});

// Dummy card. Spaces/dashes in the number are ignored.
const cardSchema = z.object({
  number: z.string().transform((v) => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\d{12,19}$/, 'Card number must be 12-19 digits.')),
  expMonth: z.coerce.number().int().min(1, 'Invalid expiry month.').max(12, 'Invalid expiry month.'),
  expYear: z.coerce.number().int().min(0).max(2100),
  cvc: z.string().regex(/^\d{3,4}$/, 'CVC must be 3 or 4 digits.'),
  holderName: z.string().trim().max(100).optional()
}, { error: 'Card details are required to pay.' });

// Paying is part of purchasing: checkout and buy-now both take the card.
const checkoutSchema = z.object({ shippingAddress: shippingAddressSchema, card: cardSchema });

const buySchema = z.object({
  productId: id('Invalid Product ID format.'),
  variantId: id('Invalid Variant ID.').optional(),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1.'),
  shippingAddress: shippingAddressSchema,
  card: cardSchema
});

// PAID is only reached through a payment; PENDING is the starting state.
const updateOrderStatusSchema = z.object({
  status: z.enum(['SHIPPED', 'DELIVERED', 'CANCELLED'])
});

// Retry payment for an order whose card was declined at purchase.
const paymentSchema = z.object({ card: cardSchema });

// --- Cart ---

const addToCartSchema = z.object({
  productId: id('Invalid Product ID format.'),
  variantId: id('Invalid Variant ID.').optional(), // required only if the product has variants
  quantity: z.coerce.number().int().min(1).optional()
});

const updateCartItemSchema = z.object({
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1.')
});

// --- Comment ---

const createCommentSchema = z.object({
  content: z.string().min(1, 'Content is required.'),
  productId: id('Invalid Product ID.'),
  rating: z.coerce.number().int().min(1, 'Rating is 1-5.').max(5, 'Rating is 1-5.').optional()
});

const commentReactionSchema = z.object({
  type: z.enum(['LIKE', 'DISLIKE'])
});

const commentReplySchema = z.object({
  content: z.string().min(1, 'Content is required.')
});

// --- Category ---

const categorySchema = z.object({
  name: z.string().min(1, 'Category name is required.'),
  description: z.string().optional()
});

const categoryUpdateSchema = categorySchema.partial();

module.exports = {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  changePasswordSchema,
  shopCreateSchema,
  shopUpdateSchema,
  shopStatusSchema,
  userRoleSchema,
  productSchema,
  productUpdateSchema,
  buySchema,
  checkoutSchema,
  paymentSchema,
  updateOrderStatusSchema,
  addToCartSchema,
  updateCartItemSchema,
  createCommentSchema,
  commentReactionSchema,
  commentReplySchema,
  variantSchema,
  variantUpdateSchema,
  categorySchema,
  categoryUpdateSchema
};
