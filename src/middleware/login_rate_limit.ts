import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { errors, jwtVerify } from 'jose';
import { log } from '../logger';

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export function createLoginRateLimit(secret: string): RequestHandler {
  const key = new TextEncoder().encode(secret);
  return rateLimit({
    windowMs: FIFTEEN_MINUTES,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    message: { message: 'Too many requests. Please try again later.' },
    async keyGenerator(req, res) {
      // Azure identifies the immediate caller. Only the storefront can attest
      // to a visitor behind it; direct requests use their own connection IP.
      const forwarded = req.get('x-login-client');
      if (forwarded) {
        try {
          const { payload } = await jwtVerify(forwarded, key, {
            algorithms: ['HS256'],
            issuer: 'ctrl-alt-elite-frontend',
            audience: 'ctrl-alt-elite-login-limit',
            requiredClaims: ['sub', 'exp'],
            maxTokenAge: '30s',
          });
          if (payload.sub && isIP(payload.sub))
            return ipKeyGenerator(payload.sub);
        } catch (error) {
          if (!(error instanceof errors.JOSEError)) throw error;
        }
        log('warn', 'Ignoring invalid login client identity', {
          correlationId: res.locals.correlationId,
        });
      }
      if (!req.ip) throw new Error('Missing login client IP');
      return ipKeyGenerator(req.ip);
    },
  });
}
