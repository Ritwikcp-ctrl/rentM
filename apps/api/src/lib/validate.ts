import type { Request } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppError } from './errors.js';

/**
 * Parse and validate an arbitrary payload with a Zod schema, throwing a 400 AppError on failure.
 */
export function parseWithSchema<Output, Def extends ZodTypeDef, Input>(
  schema: ZodType<Output, Def, Input>,
  data: unknown,
): Output {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', result.error.flatten());
  }
  return result.data;
}

/**
 * Extract a required single route parameter from Express 5 `req.params`.
 */
export function requireParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', `Route parameter "${name}" must be a non-empty string`);
  }
  return value;
}
