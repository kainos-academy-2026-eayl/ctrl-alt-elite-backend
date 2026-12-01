import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logRequest } from '../logger';

const SAFE_ID = /^[\w-]{1,64}$/;

export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.get('x-correlation-id');
  const correlationId =
    incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.correlationId = correlationId;
  res.setHeader('x-correlation-id', correlationId);

  if (req.path === '/health') {
    next();
    return;
  }

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const status = res.statusCode;
    logRequest(status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', {
      correlationId,
      method: req.method,
      // Route pattern (e.g. /api/products/:id) so ids and query strings are never logged
      path: req.route ? `${req.baseUrl}${req.route.path}` : req.path,
      status,
      durationMs:
        Math.round(Number(process.hrtime.bigint() - start) / 1e4) / 100,
    });
  });
  next();
}
