import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app';
import type { PrismaClient } from '../src/generated/prisma/client';

function forwardedRequest(options: { trustProxy?: boolean } = {}) {
  const app = createApp(
    {} as PrismaClient,
    'http://localhost:5500',
    'test-only-secret-with-at-least-32-bytes',
    undefined,
    options,
  );
  app.get('/request-info', (req, res) => {
    res.json({
      ip: req.ip,
      peer: req.socket.remoteAddress,
      protocol: req.protocol,
    });
  });

  return request(app)
    .get('/request-info')
    .set('X-Forwarded-For', '192.0.2.1, 198.51.100.2')
    .set('X-Forwarded-Proto', 'https')
    .expect(200);
}

test('trusts only the nearest proxy for the caller IP and recognises HTTPS', async () => {
  const { body } = await forwardedRequest({ trustProxy: true });
  assert.equal(body.ip, '198.51.100.2');
  assert.equal(body.protocol, 'https');
});

test('ignores forwarded headers by default and when proxy trust is disabled', async () => {
  for (const options of [{}, { trustProxy: false }]) {
    const { body } = await forwardedRequest(options);
    assert.equal(body.ip, body.peer);
    assert.equal(body.protocol, 'http');
  }
});
