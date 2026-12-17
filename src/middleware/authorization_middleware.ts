import type { RequestHandler } from 'express';
import { errors, jwtVerify, SignJWT } from 'jose';
import type { PrismaClient } from '../generated/prisma/client';
import { log } from '../logger';
import {
  staffRoles,
  supportedRoles,
  type UserRole,
} from '../models/login_model';

const issuer = 'ctrl-alt-elite-backend';
const audience = 'ctrl-alt-elite-api';

export function createAuthorization(
  database: PrismaClient,
  secret: string,
  options: { staffEntraTenantId?: string } = {},
) {
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('JWT_SECRET must contain at least 32 bytes.');
  }
  const key = new TextEncoder().encode(secret);

  async function issueToken(userId: string, entraIdentityId?: string) {
    if (entraIdentityId !== undefined && !entraIdentityId.trim()) {
      throw new Error('An Entra identity ID must not be empty.');
    }
    return new SignJWT({
      ...(entraIdentityId === undefined ? {} : { entraIdentityId }),
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);
  }

  function requireRole(
    roles: readonly UserRole[],
    accessLabel: string,
    privileges: string,
  ): RequestHandler {
    return async (req, res, next) => {
      const denyAuthentication = () => {
        log('warn', `${accessLabel} access denied`, {
          correlationId: res.locals?.correlationId,
          reason: 'Invalid authentication',
        });
        res.setHeader('WWW-Authenticate', 'Bearer');
        res.status(401).json({ message: 'Authentication required.' });
      };
      const match = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '');
      const token = match?.[1];
      if (!token) {
        denyAuthentication();
        return;
      }

      let userId: string;
      let entraIdentityId: string | undefined;
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer,
          audience,
          requiredClaims: ['sub', 'iat', 'exp'],
          maxTokenAge: '1h',
        });
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
          denyAuthentication();
          return;
        }
        userId = payload.sub;
        entraIdentityId =
          typeof payload.entraIdentityId === 'string'
            ? payload.entraIdentityId
            : undefined;
      } catch (error) {
        if (!(error instanceof errors.JOSEError)) throw error;
        denyAuthentication();
        return;
      }

      const user: {
        role: string;
        entraIdentity?: { id: string; tenantId: string } | null;
      } | null = options.staffEntraTenantId
        ? await database.user.findUnique({
            where: { id: userId },
            select: {
              role: true,
              entraIdentity: { select: { id: true, tenantId: true } },
            },
          })
        : await database.user.findUnique({
            where: { id: userId },
            select: { role: true },
          });
      if (!user) {
        denyAuthentication();
        return;
      }
      if (
        options.staffEntraTenantId &&
        staffRoles.some((role) => role === user.role) &&
        (!entraIdentityId ||
          user.entraIdentity?.id !== entraIdentityId ||
          user.entraIdentity.tenantId !== options.staffEntraTenantId)
      ) {
        denyAuthentication();
        return;
      }
      if (!(roles as readonly string[]).includes(user.role)) {
        log('warn', `${accessLabel} access denied`, {
          correlationId: res.locals?.correlationId,
          reason: `${privileges} privileges required`,
        });
        res.status(403).json({
          message: `Access denied. ${privileges} privileges required.`,
        });
        return;
      }
      res.locals.userId = userId;
      next();
    };
  }

  return {
    issueToken,
    requireAuthenticatedUser: requireRole(
      supportedRoles,
      'Profile',
      'Authenticated user',
    ),
    requireAdmin: requireRole(['ADMIN'], 'Admin', 'Administrator'),
    requireCustomer: requireRole(['CUSTOMER'], 'Wheel', 'Customer'),
    requireStaff: requireRole(
      ['ADMIN', 'CUSTOMER_SERVICE'],
      'Staff',
      'Administrator or customer service',
    ),
    requireInventory: requireRole(
      ['ADMIN', 'INVENTORY_MANAGEMENT'],
      'Inventory',
      'Administrator or inventory management',
    ),
    requireAnyStaff: requireRole(staffRoles, 'Staff', 'Staff'),
    requireTicketUser: requireRole(
      ['CUSTOMER', 'ADMIN'],
      'Support ticket',
      'Customer or administrator',
    ),
    requireUser: requireRole(
      ['CUSTOMER', 'ADMIN', 'CUSTOMER_SERVICE'],
      'Account',
      'Signed-in user',
    ),
  };
}
