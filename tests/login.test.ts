import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { hash } from 'argon2';
import { SignJWT } from 'jose';
import request from 'supertest';
import { createApp } from '../src/app';
import { RoleNotDeterminedError } from '../src/errors/login_errors';
import type { PrismaClient } from '../src/generated/prisma/client';
import { authenticateUser } from '../src/service/login_service';

const password = 'Password123';
let passwordHash: string;

before(async () => {
  passwordHash = await hash(password);
});

function databaseReturning(user: Record<string, unknown> | null) {
  const findUnique = async () => user;
  return { user: { findUnique } } as unknown as PrismaClient;
}

const credentials = { email: ' Admin@Company.com ', password };
const secret = 'test-only-secret-with-at-least-32-bytes';

test('direct login limits ten failures for 15 minutes, not successful logins', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const database = databaseReturning({
    id: 'user-1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'admin@company.com',
    passwordHash,
    role: 'CUSTOMER',
  });
  const api = request(createApp(database, 'http://localhost:5500', secret));
  const login = () => api.post('/api/auth/login');
  const invalid = { ...credentials, password: 'wrong' };
  for (let attempt = 0; attempt < 9; attempt++) {
    assert.equal((await login().send(invalid)).status, 401);
  }
  assert.equal((await login().send(credentials)).status, 200);
  assert.equal((await login().send(invalid)).status, 401);
  const blocked = await login()
    .set('X-Forwarded-For', '192.0.2.10')
    .set('X-Login-Client', 'untrusted')
    .send(credentials);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers['retry-after'], '900');
  assert.deepEqual(blocked.body, {
    message: 'Too many requests. Please try again later.',
  });
  assert.equal((await api.get('/health')).status, 200);
  context.mock.timers.tick(899_000);
  assert.equal((await login().send(credentials)).status, 429);
  context.mock.timers.tick(1000);
  assert.equal((await login().send(credentials)).status, 200);
});

test('isolates login failures by visitor behind the storefront and trusted ingress', async () => {
  const app = createApp(
    databaseReturning(null),
    'http://localhost:5500',
    secret,
    undefined,
    {
      trustProxy: true,
    },
  );
  const api = request(app);
  const visitor = (ip: string) =>
    new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('ctrl-alt-elite-frontend')
      .setAudience('ctrl-alt-elite-login-limit')
      .setSubject(ip)
      .setIssuedAt()
      .setExpirationTime('30s')
      .sign(new TextEncoder().encode(secret));
  const login = (forwardedFor: string) =>
    api.post('/api/auth/login').set('X-Forwarded-For', forwardedFor);
  const storefrontLogin = async (ip: string) =>
    login('10.0.0.1')
      .set('X-Login-Client', await visitor(ip))
      .send(credentials);
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await storefrontLogin('192.0.2.1')).status, 401);
  }
  assert.equal((await storefrontLogin('192.0.2.1')).status, 429);
  assert.equal((await storefrontLogin('192.0.2.2')).status, 401);
  assert.equal(
    (await login('192.0.2.2, 192.0.2.1').send(credentials)).status,
    429,
  );
  assert.equal((await login('192.0.2.2').send(credentials)).status, 401);
});

for (const role of [
  'CUSTOMER',
  'ADMIN',
  'CUSTOMER_SERVICE',
  'INVENTORY_MANAGEMENT',
]) {
  test(`returns the user id, name, email and ${role} role on success`, async () => {
    const database = databaseReturning({
      id: 'user-1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'admin@company.com',
      passwordHash,
      role,
    });
    assert.deepEqual(await authenticateUser(database, credentials), {
      userId: 'user-1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'admin@company.com',
      role,
    });
  });
}

test('looks the user up by trimmed, lowercased email', async () => {
  let where: unknown;
  const database = {
    user: {
      findUnique: async (query: { where: unknown }) => {
        where = query.where;
        return null;
      },
    },
  } as unknown as PrismaClient;
  await authenticateUser(database, credentials);
  assert.deepEqual(where, { email: 'admin@company.com' });
});

test('returns null for an incorrect password', async () => {
  const database = databaseReturning({
    id: 'user-1',
    email: 'admin@company.com',
    passwordHash,
    role: 'ADMIN',
  });
  assert.equal(
    await authenticateUser(database, { ...credentials, password: 'wrong' }),
    null,
  );
});

test('returns null when the user cannot be found', async () => {
  assert.equal(
    await authenticateUser(databaseReturning(null), credentials),
    null,
  );
});

test('returns null for malformed credentials', async () => {
  const database = databaseReturning(null);
  for (const input of [
    undefined,
    null,
    'credentials',
    {},
    { email: 1, password },
    { email: 'a@b.c', password: 1 },
    { email: `${'a'.repeat(250)}@b.com`, password },
    { email: 'a@b.c', password: 'a'.repeat(129) },
  ]) {
    assert.equal(await authenticateUser(database, input), null);
  }
});

test('throws when the role cannot be determined', async () => {
  for (const role of [null, undefined, 'SUPERUSER']) {
    const database = databaseReturning({
      id: 'user-1',
      email: 'admin@company.com',
      passwordHash,
      role,
    });
    await assert.rejects(
      authenticateUser(database, credentials),
      RoleNotDeterminedError,
    );
  }
});

test('propagates database failures', async () => {
  const failure = new Error('Database unavailable');
  const database = {
    user: {
      findUnique: async () => {
        throw failure;
      },
    },
  } as unknown as PrismaClient;
  await assert.rejects(authenticateUser(database, credentials), failure);
});

test('Entra mode disables staff password login while preserving customer login', async () => {
  for (const role of [
    'ADMIN',
    'CUSTOMER_SERVICE',
    'INVENTORY_MANAGEMENT',
    'CUSTOMER',
  ]) {
    const database = databaseReturning({
      id: 'user-1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'admin@company.com',
      passwordHash,
      role,
    });
    const app = createApp(
      database,
      'http://localhost:3000',
      'test-only-secret-with-at-least-32-bytes',
      undefined,
      {
        staffEntra: {
          tenantId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          clientId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        },
      },
    );
    const response = await request(app)
      .post('/api/auth/login')
      .send(credentials);
    assert.equal(response.status, role === 'CUSTOMER' ? 200 : 401);
  }
});

test('login route logs success and failure events without personal data', async (context) => {
  const logged: string[] = [];
  context.mock.method(console, 'log', (line: string) => logged.push(line));
  const database = databaseReturning({
    id: 'user-1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'admin@company.com',
    passwordHash,
    role: 'CUSTOMER',
  });
  const app = createApp(database, 'http://localhost:5500', secret);

  const failed = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@company.com', password: 'WrongPassword1' });
  const succeeded = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@company.com', password });

  assert.equal(failed.status, 401);
  assert.equal(succeeded.status, 200);
  const events = logged
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.event === 'user_login')
    .map(({ event, success }) => ({ event, success }));
  assert.deepEqual(events, [
    { event: 'user_login', success: false },
    { event: 'user_login', success: true },
  ]);
  assert.ok(logged.every((line) => !line.includes('admin@company.com')));
});
