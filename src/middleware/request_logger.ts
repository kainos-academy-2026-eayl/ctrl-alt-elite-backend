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
  let routePath: string | undefined;
  let route = req.route;
  Object.defineProperty(req, 'route', {
    configurable: true,
    enumerable: true,
    get: () => route,
    set: (matchedRoute: Request['route']) => {
      route = matchedRoute;
      if (matchedRoute && typeof matchedRoute.path === 'string') {
        routePath = `${req.baseUrl}${matchedRoute.path}`;
      }
    },
  });

  let finalized = false;
  const finalize = (interrupted = false) => {
    if (finalized) return;
    finalized = true;
    const status = res.statusCode;
    logRequest(
      interrupted
        ? 'warn'
        : status >= 500
          ? 'error'
          : status >= 400
            ? 'warn'
            : 'info',
      {
        correlationId,
        method: req.method,
        // Route pattern (e.g. /api/products/:id) so ids and query strings are never logged
        path: routePath ?? 'unmatched',
        status: interrupted ? null : status,
        ...(interrupted ? { interrupted: true } : {}),
        durationMs:
          Math.round(Number(process.hrtime.bigint() - start) / 1e4) / 100,
      },
    );
  };
  res.on('finish', () => finalize());
  res.on('close', () => {
    if (!res.writableFinished) finalize(true);
  });
  next();
}
