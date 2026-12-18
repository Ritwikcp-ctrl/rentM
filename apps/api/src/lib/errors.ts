import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiErrorBody, ErrorCode } from '@compute/shared-types';

/**
 * Structured application error mapped to consistent HTTP JSON responses.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: unknown;

  constructor(statusCode: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

/**
 * Wrap async Express route handlers so rejected promises reach the error middleware.
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

/**
 * Express terminal error handler converting thrown errors into ApiErrorBody payloads.
 */
export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    const body: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error';
  const body: ApiErrorBody = {
    error: {
      code: 'INTERNAL_ERROR',
      message,
    },
  };
  res.status(500).json(body);
}
