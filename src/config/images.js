'use strict';

/**
 * Product image rules.
 * A product gallery must contain at least MIN_PRODUCT_IMAGES views
 * (e.g. FRONT, BACK, LEFT, RIGHT) and always exposes a thumbnail.
 */
const MIN_PRODUCT_IMAGES = Number(process.env.MIN_PRODUCT_IMAGES) || 4;
const MAX_PRODUCT_IMAGES = Number(process.env.MAX_PRODUCT_IMAGES) || 10;
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per file

const IMAGE_VIEWS = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM', 'DETAIL', 'LIFESTYLE', 'OTHER'];
const IMAGE_FORMATS = ['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'SVG'];

// Default order in which views are assigned when the client does not label them
const DEFAULT_VIEW_ORDER = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM', 'DETAIL', 'LIFESTYLE'];

const THUMBNAIL_TRANSFORM = 'c_fill,g_auto,w_400,h_400,q_auto,f_auto';

/**
 * Build a thumbnail URL from a full-size image URL.
 * Cloudinary URLs get an on-the-fly crop/resize transformation; other URLs are returned as-is.
 */
const buildThumbnailUrl = (url) => {
  if (!url) return null;
  if (url.includes('res.cloudinary.com') && url.includes('/image/upload/')) {
    return url.replace('/image/upload/', `/image/upload/${THUMBNAIL_TRANSFORM}/`);
  }
  return url;
};

/** Guess the ImageType enum value from a URL or mimetype. */
const detectFormat = (value = '') => {
  const ext = String(value).split('?')[0].split('/').pop().split('.').pop().toUpperCase();
  if (ext === 'SVG+XML') return 'SVG';
  return IMAGE_FORMATS.includes(ext) ? ext : 'JPG';
};

/** Assign a view to every image that lacks one, using the first unused default views. */
const assignViews = (images, existing = []) => {
  const used = new Set(existing.map((i) => i.view).filter(Boolean));
  images.forEach((img) => img.view && used.add(img.view));
  const free = DEFAULT_VIEW_ORDER.filter((v) => !used.has(v));
  return images.map((img) => (img.view ? img : { ...img, view: free.shift() || 'OTHER' }));
};

/** Add a thumbnail (explicit or derived from the first image) and image count to a product for API output. */
const withGallery = (product) => {
  if (!product) return product;
  const images = product.images || [];
  return {
    ...product,
    thumbnail: product.thumbnail || buildThumbnailUrl(images[0]?.url),
    imageCount: images.length,
    galleryComplete: images.length >= MIN_PRODUCT_IMAGES,
  };
};

module.exports = {
  MIN_PRODUCT_IMAGES,
  MAX_PRODUCT_IMAGES,
  MAX_IMAGE_SIZE_BYTES,
  IMAGE_VIEWS,
  IMAGE_FORMATS,
  buildThumbnailUrl,
  detectFormat,
  assignViews,
  withGallery,
};
