'use strict';
require('./src/config/env'); // loads and validates environment variables

// Global Diagnostic Handlers (Catch silent crashes)
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err.stack);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

console.log(`Starting E-comus Server (${process.env.NODE_ENV || 'development'})...`);

const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./src/config/swagger');

// Import routes
const authRoutes = require('./src/routes/auth.routes');
const productPublicRoutes = require('./src/routes/product.public.routes');
const productAdminRoutes = require('./src/routes/product.admin.routes');
const variantRoutes = require('./src/routes/Variant.routes');
const cartRoutes = require('./src/routes/cart.routes');
const orderRoutes = require('./src/routes/order.routes');
const commentRoutes = require('./src/routes/comment.routes');
const categoryRoutes = require('./src/routes/category.routes');
const shopRoutes = require('./src/routes/shop.routes');
const userAdminRoutes = require('./src/routes/user.admin.routes');
const { startOrderExpiryJob } = require('./src/utils/orders');

const { errorHandler } = require('./src/middleware/error.middleware');
const prisma = require('./src/config/db');

const app = express();

// Security & parsing
app.set('trust proxy', 1); // behind a load balancer / reverse proxy in production
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
// Auth uses httpOnly cookies, so CORS must name the allowed origins and allow credentials.
// CORS_ORIGIN=* opens the API to every website (each caller's origin is echoed back, since browsers
// reject a literal "*" together with cookies). A comma-separated list restricts it to those sites.
const openCors = process.env.CORS_ORIGIN?.trim() === '*';
const allowedOrigins = process.env.CORS_ORIGIN && !openCors
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : null;
app.use(cors({
  // No list: reflect the caller's origin in development, same-origin only in production.
  origin: openCors || allowedOrigins || process.env.NODE_ENV !== 'production',
  credentials: true,
}));
app.use(cookieParser());

// CSRF defence for cookie auth: reject state-changing requests from origins not on the list.
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (!origin || !allowedOrigins || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const self = `${req.protocol}://${req.get('host')}`;
  if (origin === self || allowedOrigins.includes(origin)) return next();
  return res.status(403).json({ success: false, message: 'Origin not allowed.' });
});
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Swagger docs
// Raw OpenAPI spec as JSON.
app.get('/api-docs.json', (req, res) => res.json(swaggerSpec));
// Only browsers (which ask for text/html) get the Swagger UI page; API clients such as
// curl, Postman or fetch get a normal JSON response instead of HTML.
app.get(['/api-docs', '/api-docs/'], (req, res, next) => {
  if ((req.get('accept') || '').includes('text/html')) return next();
  return res.json({
    success: true,
    message: 'Open /api-docs in a browser for the interactive docs.',
    data: { docs: '/api-docs', openapi: '/api-docs.json' },
  });
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'E-comus API Docs',
}));

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/', (req, res) => res.json({ success: true, message: 'E-comus API', docs: '/api-docs', health: '/health' }));

// Liveness + database readiness (used by Docker HEALTHCHECK / load balancers)
app.get('/health', async (req, res) => {
  let database = 'ok';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (e) {
    database = 'unreachable';
  }
  res.status(database === 'ok' ? 200 : 503).json({
    status: database === 'ok' ? 'ok' : 'degraded',
    database,
    uptime: process.uptime(),
    timestamp: new Date(),
  });
});

// Routes
app.use('/api/auth/users', authRoutes);
app.use('/api/public/products', productPublicRoutes);
app.use('/api/admin/products', productAdminRoutes);
app.use('/api/public/products', variantRoutes);
app.use('/api/auth/cart', cartRoutes);
app.use('/api/auth/orders', orderRoutes);
app.use('/api/public/comments', commentRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/shops', shopRoutes);
app.use('/api/admin/users', userAdminRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// Global error handler
app.use(errorHandler);

const PORT = Number(process.env.PORT) || 3000;

// Cancel unpaid orders past their payment deadline and release their stock.
startOrderExpiryJob();

const server = app.listen(PORT, () => {
  console.log(`E-comus API running on port ${PORT}`);
  console.log(`Swagger docs: http://localhost:${PORT}/api-docs`);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try killing the other process.`);
  } else {
    console.error('Server Error:', e.message);
  }
  process.exit(1);
});

// Graceful shutdown (docker stop / Kubernetes / PaaS send SIGTERM)
const shutdown = (signal) => {
  console.log(`${signal} received, shutting down...`);
  server.close(async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = app;