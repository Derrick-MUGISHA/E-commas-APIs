'use strict';

const express = require('express');
const {
  createProduct, updateProduct, deleteProduct,
  uploadProductImages, setProductThumbnail, deleteProductImage,
} = require('../controller/Product.controller');
const { productImagesUpload, thumbnailUpload } = require('../middleware/upload.middleware');
const { authenticate, requireAdminOrSeller } = require('../middleware/Auth.middleware');
const { canManageProduct } = require('../middleware/Shop.middleware');

// Admins manage every product; sellers only their own shop's products.
const manage = [authenticate, requireAdminOrSeller, canManageProduct('id')];
const { validateSchema } = require('../middleware/Zod.middleware');
const { productSchema, productUpdateSchema } = require('../validations/schemas');

const router = express.Router();

/**
 * @swagger
 * /api/admin/products:
 *   post:
 *     tags: [Product Management]
 *     summary: Create a product (admin, or seller in their own shop)
 *     security:
 *       - CookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductCreateRequest'
 *     responses:
 *       201:
 *         description: Created
 */
router.post(
  '/',
  authenticate,
  requireAdminOrSeller,
  validateSchema(productSchema),
  createProduct
);

/**
 * @swagger
 * /api/admin/products/{id}:
 *   patch:
 *     tags: [Product Management]
 *     summary: Update an existing product
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductUpdateRequest'
 *     responses:
 *       200:
 *         description: Updated
 */
router.patch(
  '/:id',
  ...manage,
  validateSchema(productUpdateSchema),
  updateProduct
);

/**
 * @swagger
 * /api/admin/products/{id}:
 *   delete:
 *     tags: [Product Management]
 *     summary: Delete a product
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Deleted
 */
router.delete('/:id', ...manage, deleteProduct);

/**
 * @swagger
 * /api/admin/products/{id}/images:
 *   post:
 *     tags: [Product Management]
 *     summary: Upload product gallery images (min 4 views, max 10) and an optional thumbnail
 *     description: |
 *       Uploads to Cloudinary. After the upload the product must have at least 4 images in total,
 *       so the first upload needs 4 or more files. If no thumbnail is sent and the product has none,
 *       one is generated from the first image (400x400 crop).
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [images]
 *             properties:
 *               images:
 *                 type: array
 *                 items: { type: string, format: binary }
 *                 description: 4 to 10 image files (JPG, PNG, WEBP, max 5 MB each)
 *               thumbnail:
 *                 type: string
 *                 format: binary
 *                 description: Optional dedicated thumbnail image
 *               views:
 *                 type: string
 *                 example: FRONT,BACK,LEFT,RIGHT
 *                 description: Optional view label per image, in order (FRONT, BACK, LEFT, RIGHT, TOP, BOTTOM, DETAIL, LIFESTYLE, OTHER)
 *     responses:
 *       201:
 *         description: Images uploaded
 *       400:
 *         description: Fewer than 4 or more than 10 images
 */
router.post('/:id/images', ...manage, productImagesUpload, uploadProductImages);

/**
 * @swagger
 * /api/admin/products/{id}/images/{imageId}:
 *   delete:
 *     tags: [Product Management]
 *     summary: Delete one gallery image (refused if it would leave fewer than 4)
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *       - in: path
 *         name: imageId
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Image deleted
 */
router.delete('/:id/images/:imageId', ...manage, deleteProductImage);

/**
 * @swagger
 * /api/admin/products/{id}/thumbnail:
 *   patch:
 *     tags: [Product Management]
 *     summary: Set the product thumbnail (upload a file, give a URL, or pick a gallery image)
 *     security:
 *       - CookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               thumbnail: { type: string, format: binary }
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               url: { type: string, description: Any image URL }
 *               imageId: { type: string, format: uuid, description: Use one of the product's gallery images }
 *     responses:
 *       200:
 *         description: Thumbnail updated
 */
router.patch('/:id/thumbnail', ...manage, thumbnailUpload, setProductThumbnail);

module.exports = router;
