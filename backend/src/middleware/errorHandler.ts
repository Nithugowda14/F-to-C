import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../utils/errors';
import { logger } from '../config/logger';
import { env } from '../config/env';

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Cannot ${req.method} ${req.originalUrl}`,
    },
    requestId: req.requestId,
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
      requestId: req.requestId,
    });
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_ID', message: `Invalid identifier for ${err.path}` },
      requestId: req.requestId,
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    res.status(400).json({
      success: false,
      error: { code: 'DB_VALIDATION_ERROR', message: err.message },
      requestId: req.requestId,
    });
    return;
  }

  const maybeMongo = err as { code?: number; keyValue?: Record<string, unknown> };
  if (maybeMongo && maybeMongo.code === 11000) {
    const fields = maybeMongo.keyValue ? Object.keys(maybeMongo.keyValue).join(', ') : 'field';
    res.status(409).json({
      success: false,
      error: { code: 'DUPLICATE_KEY', message: `A record with that ${fields} already exists` },
      requestId: req.requestId,
    });
    return;
  }

  logger.error({ err, requestId: req.requestId, path: req.originalUrl }, 'Unhandled server error');
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: env.NODE_ENV === 'production' ? 'An unexpected error occurred' : String((err as Error)?.message ?? err),
    },
    requestId: req.requestId,
  });
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
