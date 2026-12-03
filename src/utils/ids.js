'use strict';

// Primary keys are UUIDs (Prisma @default(uuid()))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isId = (value) => typeof value === 'string' && UUID.test(value);

module.exports = { isId, UUID };
