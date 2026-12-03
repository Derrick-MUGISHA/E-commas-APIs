'use strict';

const { sendError } = require('../utils/response');

/**
 * Zod validation middleware.
 * Replaces req.body with the parsed (coerced, unknown-keys-stripped) data.
 * @param {import('zod').ZodSchema} schema
 */
const validateSchema = (schema) => {
  if (!schema || typeof schema.safeParse !== 'function') {
    throw new Error('validateSchema() was given an undefined schema: check the export in validations/schemas.js');
  }
  return (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    const errors = result.error.issues.map((issue) => ({
      path: (issue.path || []).join('.'),
      message: issue.message,
    }));
    return sendError(res, 'Validation failed.', 422, errors);
  }
  req.body = result.data;
  next();
  };
};

module.exports = { validateSchema };
