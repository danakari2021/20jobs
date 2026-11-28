import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (code: string, message?: string, details?: unknown) =>
  new HttpError(400, code, message, details);
export const unauthorized = (code = 'UNAUTHENTICATED') => new HttpError(401, code);
export const forbidden = (code = 'FORBIDDEN', message?: string) => new HttpError(403, code, message);
export const notFound = (code = 'NOT_FOUND') => new HttpError(404, code);
export const conflict = (code: string, message?: string, details?: unknown) =>
  new HttpError(409, code, message, details);

/** Wraps async handlers so rejections reach the error middleware. */
export function handler(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

/** Parses a request body with a zod schema, throwing a 400 with field details. */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw badRequest(
      'VALIDATION_FAILED',
      'Request validation failed',
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}

export function errorMiddleware(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof HttpError) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details ?? null },
    });
    return;
  }
  const message = error instanceof Error ? error.message : 'Unexpected error';
  if (message.startsWith('INVALID_AMOUNT') || message.startsWith('TOO_MANY_DECIMALS')) {
    res.status(400).json({ error: { code: message, message: 'Invalid amount', details: null } });
    return;
  }
  console.error('[api] unhandled error', error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error', details: null } });
}
