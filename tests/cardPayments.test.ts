import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import Stripe from 'stripe';
import request from 'supertest';
import { createApp } from '../src/app';
import type { PrismaClient } from '../src/generated/prisma/client';
import { createAuthorization } from '../src/middleware/authorization_middleware';
import {
  type CheckoutSession,
  type CheckoutSessionRequest,
  createStripeGateway,
  type PaymentEvent,
  type PaymentGateway,
} from '../src/service/payment_gateway';

const secret = 'test-only-secret-with-at-least-32-bytes';
const customerId = 'customer-1';
const orderId = '6c0d342d-3f30-475d-8a13-2742cf09c105';
const lampId = '11111111-1111-4111-8111-111111111111';
const sessionId = 'cs_test_123';
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_123';
const discountCode = `SPIN-${'F0'.repeat(16)}`;

const cardBody = {
  items: [{ productId: lampId, quantity: 2 }],
  customer: {
    firstName: 'Sam',
    lastName: 'Jones',
    email: 'sam@example.com',
    phone: '07700900123',
  },
  address: { line1: '1 High Street', town: 'Belfast', postcode: 'BT1 1AA' },
  deliveryOption: 'express',
  paymentMethod: 'card',
};

type Where = Record<string, unknown>;

/** An in-memory order and product, enough for the card payment flow. */
function fakeDatabase(initial: Where = {}) {
  const reward = {
    prize: 'PERCENT_30',
    orderId: null as string | null,
    redeemedAt: null as Date | null,
    expiresAt: new Date(Date.now() + 600_000),
  };
  const state: Where & { stock: number } = {
    id: orderId,
    order_total: 54.97,
    customerId,
    order_status: 'AWAITING_PAYMENT',
    payment_method: 'CARD',
    stripe_checkout_session_id: sessionId,
    stock: 3,
    ...initial,
  };
  const matches = (where: Where) =>
    Object.entries(where).every(([key, value]) => state[key] === value);
  const orderRow = () => ({
    id: orderId,
    order_total: state.order_total,
    wheelReward: reward.orderId === orderId ? { customerId } : null,
    order_status: state.order_status,
    payment_method: state.payment_method,
    stripe_checkout_session_id: state.stripe_checkout_session_id,
    createdAt: new Date('2026-12-03T10:00:00Z'),
    first_name: 'Sam',
    last_name: 'Jones',
    email: 'sam@example.com',
    phone: '07700900123',
    address_line1: '1 High Street',
    address_line2: null,
    town: 'Belfast',
    postcode: 'BT1 1AA',
    delivery_option: 'express',
    delivery_price_pence: 499,
    products: [
      {
        product_id: lampId,
        amount: 2,
        unit_price_pence: 2499,
        product: { name: 'Desk Lamp' },
      },
    ],
  });
  const database = {
    state,
    reward,
    wheelReward: {
      findFirst: mock.fn(
        async ({
          where,
        }: {
          where: { code: string; expiresAt: { gt: Date } };
        }) =>
          where.code === discountCode &&
          reward.expiresAt > where.expiresAt.gt &&
          !reward.orderId &&
          !reward.redeemedAt
            ? reward
            : null,
      ),
      updateMany: mock.fn(
        async ({ where, data }: { where: Where; data: Where }) => {
          if (where.orderId !== reward.orderId || reward.redeemedAt)
            return { count: 0 };
          Object.assign(reward, data);
          return { count: 1 };
        },
      ),
    },
    user: {
      findUnique: mock.fn(async (args: { select: Record<string, boolean> }) =>
        args.select.role
          ? { role: 'CUSTOMER' }
          : {
              firstName: 'Sam',
              lastName: 'Jones',
              email: 'sam@example.com',
              creditBalancePence: 1000,
            },
      ),
      updateMany: mock.fn(async () => ({ count: 1 })),
    },
    product: {
      findMany: mock.fn(async () => [
        { id: lampId, price: 24.99, stock: state.stock },
      ]),
      updateMany: mock.fn(async (args: { data: { stock: Where } }) => {
        state.stock -= args.data.stock.decrement as number;
        return { count: 1 };
      }),
      update: mock.fn(async (args: { data: { stock: Where } }) => {
        state.stock += args.data.stock.increment as number;
      }),
    },
    order: {
      create: mock.fn(async (args: { data: Where }) => {
        state.order_total = args.data.order_total;
        state.order_status = args.data.order_status;
        state.payment_method = args.data.payment_method;
        state.stripe_checkout_session_id = null;
        return orderRow();
      }),
      findFirst: mock.fn(async (args: { where: Where }) =>
        matches(args.where) ? orderRow() : null,
      ),
      findUnique: mock.fn(async (args: { where: Where }) =>
        matches(args.where) ? orderRow() : null,
      ),
      findMany: mock.fn(async (args: { where: Where }) =>
        matches(args.where) ? [orderRow()] : [],
      ),
      update: mock.fn(async (args: { data: Where }) => {
        Object.assign(state, args.data);
      }),
      updateMany: mock.fn(async (args: { where: Where; data: Where }) => {
        if (!matches(args.where)) return { count: 0 };
        Object.assign(state, args.data);
        return { count: 1 };
      }),
    },
    $transaction: mock.fn(async (fn: (client: unknown) => unknown) =>
      fn(database),
    ),
  };
  return database;
}

function session(overrides: Partial<CheckoutSession> = {}): CheckoutSession {
  return {
    id: sessionId,
    url: checkoutUrl,
    status: 'open',
    paymentStatus: 'unpaid',
    ...overrides,
  };
}

function fakeGateway(stripeSession = session()) {
  return {
    createCheckoutSession: mock.fn(
      async (_request: CheckoutSessionRequest) => stripeSession,
    ),
    retrieveCheckoutSession: mock.fn(async (_id: string) => stripeSession),
    expireCheckoutSession: mock.fn(async (_id: string) =>
      session({ status: 'expired', url: null }),
    ),
    parseWebhookEvent: mock.fn(
      (_payload: Buffer, signature: string): PaymentEvent => {
        if (signature !== 'valid') throw new Error('bad signature');
        return JSON.parse(_payload.toString()) as PaymentEvent;
      },
    ),
  } satisfies PaymentGateway;
}

async function appWith(
  database: ReturnType<typeof fakeDatabase>,
  gateway: PaymentGateway | null = fakeGateway(),
) {
  const app = createApp(
    database as unknown as PrismaClient,
    'http://localhost:3000',
    secret,
    undefined,
    gateway
      ? {
          payments: { gateway, storefrontOrigin: 'http://localhost:3000' },
        }
      : {},
  );
  const { issueToken } = createAuthorization(
    database as unknown as PrismaClient,
    secret,
  );
  return { app, auth: `Bearer ${await issueToken(customerId)}` };
}

async function quietly<T>(fn: () => PromiseLike<T>): Promise<T> {
  const silence = [
    mock.method(console, 'log', () => {}),
    mock.method(console, 'warn', () => {}),
    mock.method(console, 'error', () => {}),
  ];
  try {
    return await fn();
  } finally {
    for (const method of silence) method.mock.restore();
  }
}

test('GET /api/payment-methods only offers card when Stripe is configured', async () => {
  const { app } = await appWith(fakeDatabase());
  const withCard = await request(app).get('/api/payment-methods');
  assert.deepEqual(withCard.body, { paymentMethods: ['credit', 'card'] });

  const { app: creditOnly } = await appWith(fakeDatabase(), null);
  const response = await request(creditOnly).get('/api/payment-methods');
  assert.deepEqual(response.body, { paymentMethods: ['credit'] });
});

test('POST /api/orders by card reserves stock, keeps credit and returns the Stripe page', async () => {
  const database = fakeDatabase({ order_status: null });
  const gateway = fakeGateway();
  const { app, auth } = await appWith(database, gateway);
  const response = await quietly(() =>
    request(app).post('/api/orders').set('authorization', auth).send(cardBody),
  );

  assert.equal(response.status, 201);
  assert.equal(response.body.checkoutUrl, checkoutUrl);
  assert.equal(response.body.order.status, 'AWAITING_PAYMENT');
  assert.equal(response.body.order.paymentMethod, 'card');
  assert.equal(database.state.stock, 1);
  assert.equal(database.user.updateMany.mock.callCount(), 0);
  assert.equal(database.state.stripe_checkout_session_id, sessionId);

  const sent = gateway.createCheckoutSession.mock.calls[0]?.arguments[0] as {
    lines: unknown;
    successUrl: string;
    cancelUrl: string;
    customerEmail: string;
  };
  // Prices come from the database, and paid delivery is its own line.
  assert.deepEqual(sent.lines, [
    { name: 'Desk Lamp', unitAmountPence: 2499, quantity: 2 },
    { name: 'Express delivery', unitAmountPence: 499, quantity: 1 },
  ]);
  assert.equal(
    sent.successUrl,
    `http://localhost:3000/checkout/payment/complete?orderId=${orderId}`,
  );
  assert.equal(
    sent.cancelUrl,
    `http://localhost:3000/checkout/payment/cancelled?orderId=${orderId}`,
  );
  assert.equal(sent.customerEmail, 'sam@example.com');
});

test('Stripe charges the exact rounded total and redeems a reserved discount once, even after expiry', async () => {
  const db = fakeDatabase({ order_status: null });
  const gateway = fakeGateway();
  const { app, auth } = await appWith(db, gateway);
  const placed = await request(app)
    .post('/api/orders')
    .set('authorization', auth)
    .send({ ...cardBody, discountCode, confirmedTotalPence: 3998 });
  assert.equal(placed.status, 201);
  assert.equal(placed.body.order.discountPence, 1499);
  assert.deepEqual([db.reward.orderId, db.reward.redeemedAt], [orderId, null]);
  assert.equal(db.user.updateMany.mock.callCount(), 0);
  // Two lamps after 30% cost £34.99, not twice a rounded unit price.
  const lines = gateway.createCheckoutSession.mock.calls[0]?.arguments[0].lines;
  assert.equal(
    lines?.reduce((sum, line) => sum + line.unitAmountPence * line.quantity, 0),
    3998,
  );
  assert.equal(lines?.at(-1)?.unitAmountPence, 499);

  db.reward.expiresAt = new Date(0);
  gateway.retrieveCheckoutSession.mock.mockImplementation(async () =>
    session({ status: 'complete', paymentStatus: 'paid' }),
  );
  for (let i = 0; i < 2; i++) {
    const result = await request(app)
      .post(`/api/orders/${orderId}/payment/refresh`)
      .set('authorization', auth);
    assert.equal(result.body.order.status, 'PENDING');
    assert.equal(result.body.order.totalPence, 3998);
  }
  assert.ok(db.reward.redeemedAt instanceof Date);
  assert.equal(db.wheelReward.updateMany.mock.callCount(), 2);
});

test('free delivery requires express, removes the Stripe fee and survives confirmed cancellation without an extension', async () => {
  const db = fakeDatabase({ order_status: null });
  db.reward.prize = 'FREE_DELIVERY';
  const expiry = db.reward.expiresAt;
  const gateway = fakeGateway();
  const { app, auth } = await appWith(db, gateway);
  for (const deliveryOption of ['standard', 'collection-1']) {
    const refused = await request(app)
      .post('/api/orders')
      .set('authorization', auth)
      .send({ ...cardBody, discountCode, deliveryOption });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.reason, 'DELIVERY_ALREADY_FREE');
  }
  assert.equal(db.wheelReward.updateMany.mock.callCount(), 0);
  const placed = await request(app)
    .post('/api/orders')
    .set('authorization', auth)
    .send({ ...cardBody, discountCode });
  assert.equal(placed.body.order.totalPence, 4998);
  assert.equal(placed.body.order.discountPence, 499);
  assert.deepEqual(
    gateway.createCheckoutSession.mock.calls[0]?.arguments[0].lines,
    [{ name: 'Desk Lamp', unitAmountPence: 2499, quantity: 2 }],
  );
  assert.equal(db.reward.orderId, orderId);
  const cancelled = await request(app)
    .post(`/api/orders/${orderId}/payment/cancel`)
    .set('authorization', auth);
  assert.equal(cancelled.body.order.discountPence, 499);
  assert.equal(db.reward.orderId, null);
  assert.equal(db.reward.redeemedAt, null);
  assert.equal(db.reward.expiresAt, expiry);
});

test('POST /api/orders by card is refused, without ordering, when card payments are off or fail', async () => {
  const offDatabase = fakeDatabase({ order_status: null });
  const { app: off, auth } = await appWith(offDatabase, null);
  const refused = await request(off)
    .post('/api/orders')
    .set('authorization', auth)
    .send(cardBody);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /Card payments are not available/);
  assert.equal(offDatabase.order.create.mock.callCount(), 0);

  const database = fakeDatabase({ order_status: null });
  const gateway = fakeGateway();
  gateway.createCheckoutSession.mock.mockImplementation(async () => {
    throw new Error('Stripe is down');
  });
  const { app } = await appWith(database, gateway);
  const failed = await quietly(() =>
    request(app)
      .post('/api/orders')
      .set('authorization', auth)
      .send({ ...cardBody, discountCode }),
  );
  assert.equal(failed.status, 409);
  assert.equal(database.state.order_status, 'CANCELLED');
  assert.equal(database.state.stock, 3);
  assert.equal(database.reward.orderId, null);
  assert.equal(database.reward.redeemedAt, null);
});

test('a new order first releases the stock held by an earlier unpaid card checkout', async () => {
  // The customer went back from Stripe, so 2 lamps are still held.
  const database = fakeDatabase({ stock: 1 });
  const gateway = fakeGateway();
  const { app, auth } = await appWith(database, gateway);
  const response = await quietly(() =>
    request(app)
      .post('/api/orders')
      .set('authorization', auth)
      .send({ ...cardBody, paymentMethod: 'credit' }),
  );

  assert.equal(response.status, 201);
  assert.equal(
    gateway.expireCheckoutSession.mock.calls[0]?.arguments[0],
    sessionId,
  );
  // 1 + 2 released, then 2 taken by the new order.
  assert.equal(database.state.stock, 1);
  assert.equal(database.state.order_status, 'PENDING');
});

test('a slow Stripe never holds up a new credit order', async () => {
  const database = fakeDatabase({ stock: 5 });
  const gateway = fakeGateway();
  gateway.retrieveCheckoutSession.mock.mockImplementation(
    () => new Promise<CheckoutSession>(() => {}),
  );
  const { app, auth } = await appWith(database, gateway);
  const started = Date.now();
  const response = await quietly(() =>
    request(app)
      .post('/api/orders')
      .set('authorization', auth)
      .send({ ...cardBody, paymentMethod: 'credit' }),
  );

  assert.equal(response.status, 201);
  assert.ok(Date.now() - started < 5000);
});

test('Stripe webhooks need a valid signature', async () => {
  const database = fakeDatabase();
  const { app } = await appWith(database);
  const response = await request(app)
    .post('/api/payments/stripe/webhook')
    .set('stripe-signature', 'forged')
    .set('content-type', 'application/json')
    .send(JSON.stringify({ type: 'checkout.session.completed' }));

  assert.equal(response.status, 400);
  assert.equal(database.state.order_status, 'AWAITING_PAYMENT');
});

test('a completed Checkout webhook marks the order paid exactly once', async () => {
  const database = fakeDatabase();
  database.reward.orderId = orderId;
  const { app } = await appWith(database);
  const event = JSON.stringify({
    type: 'checkout.session.completed',
    session: session({ status: 'complete', paymentStatus: 'paid' }),
  });
  for (let delivery = 0; delivery < 2; delivery++) {
    const response = await quietly(() =>
      request(app)
        .post('/api/payments/stripe/webhook')
        .set('stripe-signature', 'valid')
        .set('content-type', 'application/json')
        .send(event),
    );
    assert.equal(response.status, 200);
  }
  assert.equal(database.state.order_status, 'PENDING');
  assert.equal(database.state.stock, 3);
  assert.ok(database.reward.redeemedAt instanceof Date);
  assert.equal(database.wheelReward.updateMany.mock.callCount(), 1);
});

test('an expired Checkout webhook cancels the order and puts the stock back once', async () => {
  const database = fakeDatabase({ stock: 1 });
  database.reward.orderId = orderId;
  const { app } = await appWith(database);
  const event = JSON.stringify({
    type: 'checkout.session.expired',
    session: session({ status: 'expired' }),
  });
  for (let delivery = 0; delivery < 2; delivery++) {
    await quietly(() =>
      request(app)
        .post('/api/payments/stripe/webhook')
        .set('stripe-signature', 'valid')
        .set('content-type', 'application/json')
        .send(event),
    );
  }
  assert.equal(database.state.order_status, 'CANCELLED');
  assert.equal(database.state.stock, 3);
  assert.equal(database.reward.orderId, null);
  assert.equal(database.wheelReward.updateMany.mock.callCount(), 1);
});

test('a processing payment keeps the reward until Stripe confirms failure', async () => {
  const database = fakeDatabase({ stock: 1 });
  database.reward.orderId = orderId;
  const processing = session({ status: 'complete', paymentStatus: 'unpaid' });
  const { app, auth } = await appWith(database, fakeGateway(processing));
  const pending = await request(app)
    .post(`/api/orders/${orderId}/payment/cancel`)
    .set('authorization', auth);
  assert.equal(pending.body.order.status, 'AWAITING_PAYMENT');
  assert.equal(database.reward.orderId, orderId);
  assert.equal(database.state.stock, 1);

  const failure = await request(app)
    .post('/api/payments/stripe/webhook')
    .set('stripe-signature', 'valid')
    .send({
      type: 'checkout.session.async_payment_failed',
      session: processing,
    });
  assert.equal(failure.status, 200);
  assert.equal(database.state.order_status, 'CANCELLED');
  assert.equal(database.state.stock, 3);
  assert.equal(database.reward.orderId, null);
  assert.equal(database.reward.redeemedAt, null);
});

test('refreshing a card order asks Stripe and records a completed payment', async () => {
  const database = fakeDatabase();
  const gateway = fakeGateway(
    session({ status: 'complete', paymentStatus: 'paid' }),
  );
  const { app, auth } = await appWith(database, gateway);
  const response = await quietly(() =>
    request(app)
      .post(`/api/orders/${orderId}/payment/refresh`)
      .set('authorization', auth),
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.order.status, 'PENDING');
  assert.equal(
    gateway.retrieveCheckoutSession.mock.calls[0]?.arguments[0],
    sessionId,
  );
});

test('cancelling a card payment closes the Stripe page and releases the stock', async () => {
  const database = fakeDatabase({ stock: 1 });
  const gateway = fakeGateway();
  const { app, auth } = await appWith(database, gateway);
  const response = await quietly(() =>
    request(app)
      .post(`/api/orders/${orderId}/payment/cancel`)
      .set('authorization', auth),
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.order.status, 'CANCELLED');
  assert.equal(gateway.expireCheckoutSession.mock.callCount(), 1);
  assert.equal(database.state.stock, 3);
});

test('cancelling leaves a card order alone once Stripe says it is paid', async () => {
  const database = fakeDatabase({ stock: 1 });
  const gateway = fakeGateway(
    session({ status: 'complete', paymentStatus: 'paid' }),
  );
  const { app, auth } = await appWith(database, gateway);
  const response = await quietly(() =>
    request(app)
      .post(`/api/orders/${orderId}/payment/cancel`)
      .set('authorization', auth),
  );

  assert.equal(response.body.order.status, 'PENDING');
  assert.equal(gateway.expireCheckoutSession.mock.callCount(), 0);
  assert.equal(database.state.stock, 1);
});

test('payment refresh and cancel only work on the customer’s own order', async () => {
  const database = fakeDatabase({ customerId: 'someone-else' });
  const gateway = fakeGateway();
  const { app, auth } = await appWith(database, gateway);
  for (const action of ['refresh', 'cancel']) {
    const response = await request(app)
      .post(`/api/orders/${orderId}/payment/${action}`)
      .set('authorization', auth);
    assert.equal(response.status, 404);
  }
  assert.equal(gateway.retrieveCheckoutSession.mock.callCount(), 0);
});

test('the Stripe gateway only trusts webhooks signed with the webhook secret', () => {
  const webhookSecret = 'whsec_test_only';
  const gateway = createStripeGateway('sk_test_only', webhookSecret);
  const payload = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        url: null,
        status: 'complete',
        payment_status: 'paid',
      },
    },
  });
  const signature = new Stripe(
    'sk_test_only',
  ).webhooks.generateTestHeaderString({ payload, secret: webhookSecret });

  assert.deepEqual(gateway.parseWebhookEvent(Buffer.from(payload), signature), {
    type: 'checkout.session.completed',
    session: {
      id: sessionId,
      url: null,
      status: 'complete',
      paymentStatus: 'paid',
    },
  });
  assert.throws(() =>
    gateway.parseWebhookEvent(
      Buffer.from(payload.replace('paid', 'unpaid')),
      signature,
    ),
  );
  assert.throws(() =>
    createStripeGateway('sk_test_only', undefined).parseWebhookEvent(
      Buffer.from(payload),
      signature,
    ),
  );
});
