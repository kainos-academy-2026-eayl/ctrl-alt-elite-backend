import Stripe from 'stripe';

/*
 * The small part of Stripe that checkout uses. Order code depends on this
 * interface, not on the Stripe SDK, so tests can use a fake gateway.
 */

export interface CheckoutLine {
  name: string;
  unitAmountPence: number;
  quantity: number;
}

export interface CheckoutSessionRequest {
  orderId: string;
  customerEmail: string;
  lines: readonly CheckoutLine[];
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

export interface CheckoutSession {
  id: string;
  /** The Stripe-hosted page to send the customer to, while it is open. */
  url: string | null;
  status: 'open' | 'complete' | 'expired' | null;
  paymentStatus: 'paid' | 'unpaid' | 'no_payment_required';
}

export interface PaymentEvent {
  type: string;
  /** The Checkout Session, for checkout.session.* events only. */
  session: CheckoutSession | null;
}

export interface PaymentGateway {
  createCheckoutSession(
    request: CheckoutSessionRequest,
  ): Promise<CheckoutSession>;
  retrieveCheckoutSession(sessionId: string): Promise<CheckoutSession>;
  expireCheckoutSession(sessionId: string): Promise<CheckoutSession>;
  /** Throws if the signature does not prove the event came from Stripe. */
  parseWebhookEvent(payload: Buffer, signature: string): PaymentEvent;
}

const STRIPE_TIMEOUT_MS = 4000;

const SESSION_STATUSES = ['open', 'complete', 'expired'] as const;
const PAYMENT_STATUSES = ['paid', 'unpaid', 'no_payment_required'] as const;

function oneOf<T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | null {
  return allowed.find((candidate) => candidate === value) ?? null;
}

// Stripe may add statuses; an unknown one is treated as not yet paid.
function toCheckoutSession(session: Stripe.Checkout.Session): CheckoutSession {
  return {
    id: session.id,
    url: session.url,
    status: oneOf(session.status, SESSION_STATUSES),
    paymentStatus: oneOf(session.payment_status, PAYMENT_STATUSES) ?? 'unpaid',
  };
}

/** Without a webhook secret, every webhook is rejected as unverifiable. */
export function createStripeGateway(
  secretKey: string,
  webhookSecret: string | undefined,
): PaymentGateway {
  // The frontend waits 10 seconds for an order, so Stripe calls must finish
  // well within that. Retries reuse the idempotency key, so they are safe.
  const stripe = new Stripe(secretKey, {
    timeout: STRIPE_TIMEOUT_MS,
    maxNetworkRetries: 1,
  });

  return {
    async createCheckoutSession(request) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          client_reference_id: request.orderId,
          customer_email: request.customerEmail,
          metadata: { orderId: request.orderId },
          payment_intent_data: { metadata: { orderId: request.orderId } },
          line_items: request.lines.map((line) => ({
            quantity: line.quantity,
            price_data: {
              currency: 'gbp',
              unit_amount: line.unitAmountPence,
              product_data: { name: line.name },
            },
          })),
          success_url: request.successUrl,
          cancel_url: request.cancelUrl,
          expires_at: Math.floor(request.expiresAt.getTime() / 1000),
        },
        // A retried request for the same order reuses the same session.
        { idempotencyKey: `checkout-session-${request.orderId}` },
      );
      return toCheckoutSession(session);
    },

    async retrieveCheckoutSession(sessionId) {
      return toCheckoutSession(
        await stripe.checkout.sessions.retrieve(sessionId),
      );
    },

    async expireCheckoutSession(sessionId) {
      return toCheckoutSession(
        await stripe.checkout.sessions.expire(sessionId),
      );
    },

    parseWebhookEvent(payload, signature) {
      if (!webhookSecret) {
        throw new Error('STRIPE_WEBHOOK_SECRET is not set.');
      }
      const event = stripe.webhooks.constructEvent(
        payload,
        signature,
        webhookSecret,
      );
      const isSession = event.type.startsWith('checkout.session.');
      return {
        type: event.type,
        session: isSession
          ? toCheckoutSession(event.data.object as Stripe.Checkout.Session)
          : null,
      };
    },
  };
}
