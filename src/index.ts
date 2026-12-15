import 'dotenv/config';
import { createApp } from './app';
import { createDatabase } from './config/database_config';
import { entraConfig } from './config/entra_config';
import { errorName, log } from './logger';
import type { PaymentsConfig } from './service/order_service';
import { createStripeGateway } from './service/payment_gateway';

if (!process.env.PORT) {
  throw new Error('PORT environment variable is not set');
}

const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT);

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`);
}

if (!process.env.FRONTEND_ORIGIN) {
  throw new Error('FRONTEND_ORIGIN environment variable is not set');
}
if (
  process.env.TRUST_PROXY !== undefined &&
  process.env.TRUST_PROXY !== 'true' &&
  process.env.TRUST_PROXY !== 'false'
) {
  throw new Error('TRUST_PROXY must be true or false');
}
const database = createDatabase();
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is not set');
}
const staffEntra = entraConfig(
  process.env.ENTRA_STAFF_ENABLED,
  process.env.ENTRA_TENANT_ID,
  process.env.ENTRA_CLIENT_ID,
);

// Card payments are optional: without a Stripe key, only credit is offered.
let payments: PaymentsConfig | undefined;
if (process.env.STRIPE_SECRET_KEY) {
  if (!process.env.STOREFRONT_ORIGIN) {
    throw new Error(
      'STOREFRONT_ORIGIN environment variable is not set (needed for Stripe)',
    );
  }
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    log(
      'warn',
      'STRIPE_WEBHOOK_SECRET is not set; Stripe webhooks will be rejected',
    );
  }
  payments = {
    gateway: createStripeGateway(
      process.env.STRIPE_SECRET_KEY,
      process.env.STRIPE_WEBHOOK_SECRET,
    ),
    storefrontOrigin: new URL(process.env.STOREFRONT_ORIGIN).origin,
  };
}

const app = createApp(
  database,
  process.env.FRONTEND_ORIGIN,
  process.env.JWT_SECRET,
  undefined,
  {
    enableTestErrors: process.env.ENABLE_TEST_ERRORS === 'true',
    trustProxy: process.env.TRUST_PROXY === 'true',
    ...(staffEntra ? { staffEntra } : {}),
    ...(payments ? { payments } : {}),
  },
);
await database.$connect();
if (staffEntra) {
  await Promise.all([
    database.staffEntraIdentity.findFirst({ select: { id: true } }),
    database.entraUsedToken.findFirst({ select: { tokenHash: true } }),
    database.staffEntraLinkAudit.findFirst({ select: { id: true } }),
  ]);
}
const server = app.listen(PORT, HOST, () => {
  log('info', `Listening on http://${HOST}:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      database.$disconnect().then(
        () => process.exit(0),
        (error: unknown) => {
          log('error', 'Database shutdown failed', {
            error: errorName(error),
          });
          process.exit(1);
        },
      );
    });
  });
}
