const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  // Query errors are logged by the error middleware (only 5xx), so expected 4xx cases stay quiet
  log: ['warn'],
});

// Explicit connection test for diagnostics
prisma.$connect()
  .then(() => console.log('PostgreSQL connection successful (Prisma)'))
  .catch((err) => {
    console.error('PostgreSQL connection error:', err.message);
    process.exit(1);
  });

module.exports = prisma;