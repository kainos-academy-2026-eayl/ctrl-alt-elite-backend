import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app';
import type { PrismaClient } from '../src/generated/prisma/client';

const secret = 'test-only-secret-with-at-least-32-bytes';
const database = {} as PrismaClient;

test('test-error route returns 500 when enabled', async () => {
  const app = createApp(database, 'http://localhost:5500', secret, undefined, {
    enableTestErrors: true,
  });
  const response = await request(app).get('/api/test-error');
  assert.equal(response.status, 500);
});

test('test-error route does not exist by default', async () => {
  const app = createApp(database, 'http://localhost:5500', secret);
  const response = await request(app).get('/api/test-error');
  assert.equal(response.status, 404);
});
