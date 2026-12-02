import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Request, Response } from 'express';
import express, { Router } from 'express';
import request from 'supertest';
import { requestLogger } from '../src/middleware/request_logger';

function createTestApp() {
  const app = express();
  app.use(requestLogger);
  app.use(express.json());
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  const router = Router();
  router.get('/items/:id', (_req, res) => {
    res.status(404).json({ message: 'Not found' });
  });
  router.get('/boom', () => {
    throw new Error('boom');
  });
  app.use('/api', router);
  app.use(
    (
      _error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(500).json({ message: 'Unable to complete the request.' });
    },
  );
  return app;
}

test('logs one JSON line with the route pattern, status, duration and correlation id', async (context) => {
  const info = context.mock.method(console, 'log', () => {});

  const response = await request(createTestApp())
    .get('/api/items/42?email=someone@example.com')
    .set('x-correlation-id', 'abc-123');

  assert.equal(response.headers['x-correlation-id'], 'abc-123');
  assert.equal(info.mock.callCount(), 1);
  const raw = String(info.mock.calls[0]?.arguments[0]);
  const line = JSON.parse(raw);
  assert.equal(line.service, 'backend');
  assert.equal(line.msg, 'request');
  assert.equal(line.level, 'warn');
  assert.equal(line.method, 'GET');
  assert.equal(line.path, '/api/items/:id');
  assert.equal(line.status, 404);
  assert.equal(line.correlationId, 'abc-123');
  assert.equal(typeof line.durationMs, 'number');
  assert.doesNotMatch(raw, /someone@example\.com|\/items\/42/);
});

test('marks server errors with the error level', async (context) => {
  const info = context.mock.method(console, 'log', () => {});

  await request(createTestApp()).get('/api/boom');

  assert.equal(info.mock.callCount(), 1);
  const line = JSON.parse(String(info.mock.calls[0]?.arguments[0]));
  assert.equal(line.level, 'error');
  assert.equal(line.status, 500);
  assert.equal(line.path, '/api/boom');
});

test('logs interrupted requests once without reporting a response status', (context) => {
  const info = context.mock.method(console, 'log', () => {});
  const req = {
    get: () => undefined,
    path: '/api/upload',
    method: 'POST',
    baseUrl: '',
    route: undefined,
  } as unknown as Request;
  const res = new EventEmitter() as unknown as Response;
  Object.assign(res, {
    locals: {},
    setHeader: () => {},
    statusCode: 200,
    writableFinished: false,
  });

  requestLogger(req, res, () => {});
  res.emit('close');
  res.emit('finish');

  assert.equal(info.mock.callCount(), 1);
  const line = JSON.parse(String(info.mock.calls[0]?.arguments[0]));
  assert.equal(line.level, 'warn');
  assert.equal(line.status, null);
  assert.equal(line.interrupted, true);
  assert.equal(line.path, 'unmatched');
});

test('uses a fixed path for unmatched and pre-routing failures', async (context) => {
  const info = context.mock.method(console, 'log', () => {});
  const app = createTestApp();

  await request(app).get('/api/unknown/customer@example.com');
  await request(app)
    .post('/api/unknown')
    .set('content-type', 'application/json')
    .send('{"broken":');

  assert.equal(info.mock.callCount(), 2);
  for (const call of info.mock.calls) {
    const raw = String(call.arguments[0]);
    const line = JSON.parse(raw);
    assert.equal(line.path, 'unmatched');
    assert.doesNotMatch(raw, /customer@example\.com|\/api\/unknown/);
  }
});

test('replaces a missing or unsafe correlation id with a generated one', async (context) => {
  context.mock.method(console, 'log', () => {});
  const app = createTestApp();

  const missing = await request(app).get('/api/items/1');
  const unsafe = await request(app)
    .get('/api/items/1')
    .set('x-correlation-id', 'not safe <script>');

  for (const response of [missing, unsafe]) {
    assert.match(
      String(response.headers['x-correlation-id']),
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  }
});

test('does not log health checks', async (context) => {
  const info = context.mock.method(console, 'log', () => {});

  const response = await request(createTestApp()).get('/health');

  assert.equal(response.status, 200);
  assert.ok(response.headers['x-correlation-id']);
  assert.equal(info.mock.callCount(), 0);
});
