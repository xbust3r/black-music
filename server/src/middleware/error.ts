import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiErrorResponse } from '../types.js';
import { safeLog } from './security.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function notFoundHandler(_req: Request, res: Response): void {
  const payload: ApiErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: 'Endpoint not found',
    },
  };
  res.status(404).json(payload);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  // Handle Express JSON body-parser errors (malformed JSON / payload too large)
  if (err && typeof err === 'object' && 'type' in err) {
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr.type === 'entity.too.large') {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the 100kb size limit',
        },
      } satisfies ApiErrorResponse);
      return;
    }
    if (bodyErr.type === 'entity.parse.failed' || bodyErr.status === 400) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body',
        },
      } satisfies ApiErrorResponse);
      return;
    }
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      safeLog('error', 'Server error', {
        method: req.method,
        path: req.path,
        code: err.code,
        statusCode: err.statusCode,
      });
    }
    const payload: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  const errName = err instanceof Error ? err.name : 'UnknownError';
  safeLog('error', 'Unhandled request error', {
    method: req.method,
    path: req.path,
    errorName: errName,
  });

  const payload: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected internal error occurred',
    },
  };
  res.status(500).json(payload);
}
