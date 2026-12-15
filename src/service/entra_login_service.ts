import { createHash } from 'node:crypto';
import {
  createRemoteJWKSet,
  errors,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';
import type { EntraConfig } from '../config/entra_config';
import type { PrismaClient } from '../generated/prisma/client';
import { staffRoles } from '../models/login_model';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createEntraLogin(
  database: PrismaClient,
  config: EntraConfig,
  testKeys?: JWTVerifyGetKey,
) {
  const issuer = `https://login.microsoftonline.com/${config.tenantId}/v2.0`;
  const keys =
    testKeys ??
    createRemoteJWKSet(
      new URL(
        `https://login.microsoftonline.com/${config.tenantId}/discovery/v2.0/keys`,
      ),
    );
  return async (token: unknown) => {
    if (typeof token !== 'string' || token.length > 16_384) return null;
    // The signature segment is the only part not covered by the signature, so
    // a padded or otherwise non-canonical encoding of it would verify yet hash
    // differently and slip past replay protection.
    const signature = token.split('.')[2] ?? '';
    if (Buffer.from(signature, 'base64url').toString('base64url') !== signature)
      return null;
    let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];
    try {
      ({ payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'],
        issuer,
        audience: config.clientId,
        requiredClaims: ['sub', 'iat', 'exp'],
      }));
    } catch (error) {
      if (
        error instanceof errors.JWTClaimValidationFailed ||
        error instanceof errors.JWTExpired ||
        error instanceof errors.JOSEAlgNotAllowed ||
        error instanceof errors.JOSENotSupported ||
        error instanceof errors.JWSInvalid ||
        error instanceof errors.JWTInvalid ||
        error instanceof errors.JWKSNoMatchingKey ||
        error instanceof errors.JWKSMultipleMatchingKeys ||
        error instanceof errors.JWSSignatureVerificationFailed
      )
        return null;
      throw error;
    }
    if (
      typeof payload.tid !== 'string' ||
      payload.tid.toLowerCase() !== config.tenantId ||
      typeof payload.oid !== 'string' ||
      !uuid.test(payload.oid) ||
      typeof payload.exp !== 'number' ||
      payload.aud !== config.clientId
    )
      return null;
    const objectId = payload.oid.toLowerCase();
    const expiresAt = new Date(payload.exp * 1000 + 24 * 60 * 60_000);
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return database.$transaction(async (transaction) => {
      await transaction.entraUsedToken.deleteMany({
        where: { expiresAt: { lt: new Date() } },
      });
      const consumed = await transaction.entraUsedToken.createMany({
        data: [{ tokenHash, expiresAt }],
        skipDuplicates: true,
      });
      if (consumed.count !== 1) return null;
      const identity = await transaction.staffEntraIdentity.findUnique({
        where: {
          tenantId_objectId: {
            tenantId: config.tenantId,
            objectId,
          },
        },
        include: { user: true },
      });
      if (!identity || !staffRoles.some((role) => role === identity.user.role))
        return null;
      return { identityId: identity.id, user: identity.user };
    });
  };
}
