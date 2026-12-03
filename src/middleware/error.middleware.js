'use strict';

const { MAX_PRODUCT_IMAGES, MAX_IMAGE_SIZE_BYTES } = require('../config/images');

const isProd = process.env.NODE_ENV === 'production';

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: `Image too large. Max ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB per file.`,
  LIMIT_FILE_COUNT: `Too many files. Max ${MAX_PRODUCT_IMAGES} images plus 1 thumbnail.`,
  LIMIT_UNEXPECTED_FILE: `Unexpected file field or too many files. Use "images" (max ${MAX_PRODUCT_IMAGES}) and "thumbnail" (max 1).`,
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  // Malformed JSON body
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Malformed JSON body.' });
  }

  // Multer upload errors
  if (err.name === 'MulterError') {
    return res.status(400).json({ success: false, message: MULTER_MESSAGES[err.code] || err.message });
  }

  // Prisma unique constraint violation
  if (err.code === 'P2002') {
    // Don't reveal column / constraint names.
    return res.status(409).json({ success: false, message: 'This record already exists.' });
  }

  // Prisma record not found
  if (err.code === 'P2025') {
    return res.status(404).json({ success: false, message: 'Record not found.' });
  }

  // Prisma malformed value for a column type
  if (err.code === 'P2023') {
    return res.status(400).json({ success: false, message: 'Invalid ID format.' });
  }

  // Prisma relation violation (record still referenced)
  if (err.code === 'P2014' || err.code === 'P2003') {
    return res.status(409).json({ success: false, message: 'Operation would break a related record.' });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }

  // Zod Validation Error (thrown directly)
  if (err.name === 'ZodError') {
    return res.status(422).json({
      success: false,
      message: 'Validation failed.',
      errors: (err.issues || []).map((e) => ({ path: (e.path || []).join('.'), message: e.message })),
    });
  }

  const status = err.statusCode || err.status || 500;
  if (status >= 500) console.error('Error:', err.stack || err.message);

  return res.status(status).json({
    success: false,
    message: status >= 500 && isProd ? 'Internal server error.' : err.message || 'Internal server error.',
  });
};

module.exports = { errorHandler };
