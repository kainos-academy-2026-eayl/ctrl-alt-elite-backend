import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import express from 'express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { PrismaClient } from '../src/generated/prisma/client';
import { createAuthorization } from '../src/middleware/authorization_middleware';
import { createEntraLogin } from '../src/service/entra_login_service';

const connectionString = process.env.ENTRA_TEST_DATABASE_URL;

test('real PostgreSQL atomically consumes Entra tokens and revokes sessions when unlinked', {
  // CI always provides the database, so a missing URL there fails instead of skipping.
  skip: !connectionString && !process.env.CI,
}, async () => {
  if (!connectionString)
    throw new Error('A dedicated test database is required.');
  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const objectId = randomUUID();
  const user = await database.user.create({
    data: {
      firstName: 'Test',
      lastName: 'Staff',
      email: `${randomUUID()}@example.test`,
      passwordHash: 'not-a-real-password-hash',
      role: 'ADMIN',
    },
  });
  let tokenHash: string | undefined;
  try {
    const identity = await database.staffEntraIdentity.create({
      data: { userId: user.id, tenantId, objectId },
    });
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const keys = createLocalJWKSet({
      keys: [
        { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256' },
      ],
    });
    const token = await new SignJWT({ tid: tenantId, oid: objectId })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
      .setAudience(clientId)
      .setSubject('test-subject')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    tokenHash = createHash('sha256').update(token).digest('hex');
    const login = createEntraLogin(database, { tenantId, clientId }, keys);
    const results = await Promise.all([login(token), login(token)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(results.find(Boolean)?.identityId, identity.id);
    const { issueToken, requireAdmin } = createAuthorization(
      database,
      'test-only-secret-at-least-32-bytes-long',
      {
        staffEntraTenantId: tenantId,
      },
    );
    const app = express().get('/staff', requireAdmin, (_req, res) =>
      res.sendStatus(204),
    );
    const staffToken = await issueToken(user.id, identity.id);
    assert.equal(
      (await request(app).get('/staff').auth(staffToken, { type: 'bearer' }))
        .status,
      204,
    );
    assert.equal(
      (
        await request(app)
          .get('/staff')
          .auth(await issueToken(user.id), { type: 'bearer' })
      ).status,
      401,
    );
    await database.staffEntraIdentity.delete({ where: { userId: user.id } });
    assert.equal(
      (await request(app).get('/staff').auth(staffToken, { type: 'bearer' }))
        .status,
      401,
    );
  } finally {
    await database.user.delete({ where: { id: user.id } });
    if (tokenHash)
      await database.entraUsedToken.deleteMany({ where: { tokenHash } });
    await database.$disconnect();
  }
});
