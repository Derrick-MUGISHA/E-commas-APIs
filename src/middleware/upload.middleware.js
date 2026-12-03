'use strict';

const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const { MAX_PRODUCT_IMAGES, MAX_IMAGE_SIZE_BYTES } = require('../config/images');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const cloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
);
if (!cloudinaryConfigured) {
  console.warn('Cloudinary env vars missing: image file uploads will fail (JSON image URLs still work).');
}

const storage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => ({
    folder: file.fieldname === 'thumbnail' ? 'e-comus-products/thumbnails' : 'e-comus-products',
    allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
    transformation:
      file.fieldname === 'thumbnail'
        ? [{ width: 400, height: 400, crop: 'fill', gravity: 'auto' }]
        : [{ width: 1200, height: 1200, crop: 'limit' }],
  }),
});

const imageFilter = (req, file, cb) => {
  if (/^image\/(jpe?g|png|webp)$/.test(file.mimetype)) return cb(null, true);
  const err = new Error(`Unsupported file type: ${file.mimetype}. Use JPG, PNG or WEBP.`);
  err.statusCode = 415;
  cb(err);
};

const upload = multer({
  storage,
  fileFilter: imageFilter,
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES, files: MAX_PRODUCT_IMAGES + 1 },
});

/** Refuse multipart uploads clearly when Cloudinary is not configured. */
const requireCloudinary = (mw) => (req, res, next) => {
  if (!cloudinaryConfigured && req.is('multipart/form-data')) {
    return res.status(503).json({
      success: false,
      message: 'Image uploads are not configured (set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
    });
  }
  return mw(req, res, next);
};

/** Product gallery upload: up to MAX_PRODUCT_IMAGES `images` + one optional `thumbnail`. */
const productImagesUpload = requireCloudinary(
  upload.fields([
    { name: 'images', maxCount: MAX_PRODUCT_IMAGES },
    { name: 'thumbnail', maxCount: 1 },
  ])
);

/** Remove uploaded assets from Cloudinary (best effort). */
const destroyAssets = async (publicIds = []) => {
  await Promise.all(
    publicIds.filter(Boolean).map((id) =>
      cloudinary.uploader.destroy(id).catch((e) => console.error('Cloudinary destroy failed:', id, e.message))
    )
  );
};

module.exports = upload;
module.exports.productImagesUpload = productImagesUpload;
module.exports.thumbnailUpload = requireCloudinary(upload.single('thumbnail'));
module.exports.destroyAssets = destroyAssets;
module.exports.cloudinaryConfigured = cloudinaryConfigured;
