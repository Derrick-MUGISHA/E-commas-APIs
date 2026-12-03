'use strict';

const express = require('express');
const { createVariant, updateVariant, deleteVariant, getVariant } =
  require('../controller/Variant.controller');
const { authenticate, requireAdminOrSeller } = require('../middleware/Auth.middleware');
const { canManageProduct } = require('../middleware/Shop.middleware');

// Sellers can only change variants of their own shop's products.
const manage = [authenticate, requireAdminOrSeller, canManageProduct('id')];
const { validateSchema } = require('../middleware/Zod.middleware');
const { variantSchema, variantUpdateSchema } = require('../validations/schemas');

const router = express.Router();


router.post(
  '/:id/variants',
  ...manage,
  validateSchema(variantSchema),
  createVariant
);


router.get('/:id/variants/:variantId', getVariant);


router.patch(
  '/:id/variants/:variantId',
  ...manage,
  validateSchema(variantUpdateSchema),
  updateVariant
);


router.delete('/:id/variants/:variantId', ...manage, deleteVariant);

module.exports = router;
