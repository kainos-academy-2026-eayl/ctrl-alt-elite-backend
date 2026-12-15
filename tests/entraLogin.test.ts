import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import {
  createLocalJWKSet,
  errors,
  exportJWK,
  generateKeyPair,
  SignJWT,
} from 'jose';
import { entraConfig } from '../src/config/entra_config';
import type { PrismaClient } from '../src/generated/prisma/client';
import { createEntraLogin } from '../src/service/entra_login_service';

const tenantId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const clientId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const objectId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
let signToken: (claims?: Record<string, unknown>) => Promise<string>;
let keys: ReturnType<typeof createLocalJWKSet>;

before(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  keys = createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256' }],
  });
  signToken = (claims = {}) =>
    new SignJWT({
      tid: tenantId,
      oid: objectId,
      iss: issuer,
      aud: clientId,
      sub: 'subject',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .sign(privateKey);
});

function fixture() {
  const used = new Set<string>();
  const state = { role: 'ADMIN', linked: true };
  const transaction = {
    entraUsedToken: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async ({ data }: { data: { tokenHash: string }[] }) => {
        const hash = data[0]?.tokenHash;
        if (!hash || used.has(hash)) return { count: 0 };
        used.add(hash);
        return { count: 1 };
      },
    },
    staffEntraIdentity: {
      findUnique: async ({
        where,
      }: {
        where: { tenantId_objectId: { tenantId: string; objectId: string } };
      }) => {
        const identity = where.tenantId_objectId;
        return state.linked &&
          identity.tenantId === tenantId &&
          identity.objectId === objectId
          ? { id: 'identity-1', user: { id: 'user-1', role: state.role } }
          : null;
      },
    },
  };
  const database = {
    $transaction: async (run: (tx: typeof transaction) => Promise<unknown>) =>
      run(transaction),
  } as unknown as PrismaClient;
  return {
    login: createEntraLogin(database, { tenantId, clientId }, keys),
    state,
  };
}

test('requires a valid tenant, client and explicit opt-in', () => {
  assert.equal(entraConfig(undefined, undefined, undefined), undefined);
  assert.throws(() => entraConfig('yes', tenantId, clientId));
  assert.throws(() => entraConfig('true', 'invalid', clientId));
  assert.deepEqual(entraConfig('true', tenantId.toUpperCase(), clientId), {
    tenantId,
    clientId,
  });
});

test('accepts a signed linked staff identity once, rejecting token replay', async () => {
  const { login } = fixture();
  const token = await signToken();
  assert.equal((await login(token))?.identityId, 'identity-1');
  assert.equal(await login(token), null);
});

test('rejects replay of a used token with a re-encoded signature', async () => {
  const { login } = fixture();
  const token = await signToken();
  assert.equal((await login(token))?.identityId, 'identity-1');
  assert.equal(await login(`${token}==`), null);
  assert.equal(await login(`${token}=`), null);
});

test('treats a token without kid as invalid when several signing keys match', async () => {
  const first = await generateKeyPair('RS256');
  const second = await generateKeyPair('RS256');
  const ambiguousKeys = createLocalJWKSet({
    keys: [
      { ...(await exportJWK(first.publicKey)), alg: 'RS256' },
      { ...(await exportJWK(second.publicKey)), alg: 'RS256' },
    ],
  });
  const login = createEntraLogin(
    {} as PrismaClient,
    { tenantId, clientId },
    ambiguousKeys,
  );
  const token = await new SignJWT({ tid: tenantId, oid: objectId })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setSubject('subject')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(first.privateKey);
  assert.equal(await login(token), null);
});

test('rejects invalid tenant, audience, issuer, expiry, unlinked or non-staff identities', async () => {
  const { login, state } = fixture();
  for (const claims of [
    { tid: 'dddddddd-dddd-dddd-dddd-dddddddddddd' },
    { oid: 'invalid' },
    { aud: 'other-client' },
    { iss: 'https://other.example' },
    { exp: 1 },
  ]) {
    assert.equal(await login(await signToken(claims)), null);
  }
  state.linked = false;
  assert.equal(await login(await signToken()), null);
  state.linked = true;
  state.role = 'CUSTOMER';
  assert.equal(await login(await signToken({ nonce: 'another' })), null);
  assert.equal(await login('invalid'), null);
});

test('surfaces Microsoft signing-key service timeouts rather than treating them as invalid credentials', async () => {
  const token = await signToken();
  const unavailable = createEntraLogin(
    {} as PrismaClient,
    { tenantId, clientId },
    async () => {
      throw new errors.JWKSTimeout();
    },
  );
  await assert.rejects(unavailable(token), errors.JWKSTimeout);
});
