import {
  AccountNotFoundError,
  CardPaymentUnavailableError,
  InvalidWebhookSignatureError,
  OrderNotFoundError,
} from '../errors/order_errors';
import { errorName, log } from '../logger';
import {
  type Account,
  AWAITING_PAYMENT,
  type CreateOrderInput,
  DELIVERY_OPTIONS,
  type DeliveryOption,
  findDeliveryOption,
  type OrderPayment,
  type OrderResponseDto,
  type PaymentMethod,
  toOrderResponse,
} from '../models/order_model';
import type { OrderRepository } from '../repo/order_repository';
import type {
  CheckoutLine,
  CheckoutSession,
  PaymentGateway,
} from './payment_gateway';

export interface OrderResult {
  order: OrderResponseDto;
  creditBalancePence: number;
}

export interface PlacedOrderResult extends OrderResult {
  /** For card orders: the Stripe Checkout page the customer must visit. */
  checkoutUrl?: string;
}

/** Card payments are only offered when Stripe is configured. */
export interface PaymentsConfig {
  gateway: PaymentGateway;
  /** The frontend's public origin, which Stripe returns the customer to. */
  storefrontOrigin: string;
}

// How long a new order waits for earlier card checkouts to be cancelled
// before going ahead; the cancelling carries on in the background.
const EARLIER_PAYMENTS_WAIT_MS = 2000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

// Stripe needs at least 30 minutes; the margin covers request latency.
// Reserved stock is released when the session expires.
const CHECKOUT_SESSION_LIFETIME_MS = 35 * 60 * 1000;

function checkoutLines(order: OrderResponseDto): CheckoutLine[] {
  const lines: CheckoutLine[] = order.items.map((item) => ({
    name: item.name,
    unitAmountPence: item.unitPricePence,
    quantity: item.quantity,
  }));
  if (order.deliveryPricePence > 0) {
    lines.push({
      name: order.delivery?.name ?? 'Delivery',
      unitAmountPence: order.deliveryPricePence,
      quantity: 1,
    });
  }
  return lines;
}

export function createOrderService(
  repository: OrderRepository,
  payments?: PaymentsConfig,
) {
  async function getAccount(userId: string): Promise<Account> {
    const account = await repository.findAccount(userId);
    if (!account) {
      throw new AccountNotFoundError();
    }
    return account;
  }

  async function getOrder(
    customerId: string,
    orderId: string,
  ): Promise<OrderResult> {
    const order = await repository.findForCustomer(orderId, customerId);
    if (!order) {
      throw new OrderNotFoundError();
    }
    const { creditBalancePence } = await getAccount(customerId);
    return { order: toOrderResponse(order), creditBalancePence };
  }

  function returnUrl(path: string, orderId: string, origin: string): string {
    const url = new URL(path, origin);
    url.searchParams.set('orderId', orderId);
    return url.toString();
  }

  /** Opens a Stripe Checkout Session, or cancels the order if that fails. */
  async function startCardPayment(
    config: PaymentsConfig,
    order: OrderResponseDto,
  ): Promise<string> {
    let session: CheckoutSession | undefined;
    try {
      session = await config.gateway.createCheckoutSession({
        orderId: order.id,
        customerEmail: order.customer.email,
        lines: checkoutLines(order),
        successUrl: returnUrl(
          '/checkout/payment/complete',
          order.id,
          config.storefrontOrigin,
        ),
        cancelUrl: returnUrl(
          '/checkout/payment/cancelled',
          order.id,
          config.storefrontOrigin,
        ),
        expiresAt: new Date(Date.now() + CHECKOUT_SESSION_LIFETIME_MS),
      });
      if (!session.url) {
        throw new Error('The Checkout Session has no URL.');
      }
      await repository.attachCheckoutSession(order.id, session.id);
      return session.url;
    } catch (error) {
      log('error', 'card_payment_start_failed', {
        event: 'card_payment_start_failed',
        orderId: order.id,
        error: errorName(error),
      });
      if (session) {
        await config.gateway
          .expireCheckoutSession(session.id)
          .catch(() => undefined);
      }
      await repository.releaseUnpaid({ orderId: order.id });
      throw new CardPaymentUnavailableError();
    }
  }

  /**
   * Brings an order in line with its Checkout Session. Safe to repeat: the
   * webhook, the return page and a cancellation may all report one session.
   */
  async function reconcile(session: CheckoutSession): Promise<void> {
    if (session.status === 'complete' && session.paymentStatus !== 'unpaid') {
      if (await repository.markPaid(session.id)) {
        log('info', 'order_paid', { event: 'order_paid' });
        return;
      }
      const payment = await repository.findPaymentBySession(session.id);
      if (payment?.order_status === 'CANCELLED') {
        // Money was taken for an order whose stock was released: refund it.
        log('error', 'paid_order_was_cancelled', {
          event: 'paid_order_was_cancelled',
          orderId: payment.id,
        });
      }
    } else if (session.status === 'expired') {
      if (await repository.releaseUnpaid({ sessionId: session.id })) {
        log('info', 'card_payment_expired', { event: 'card_payment_expired' });
      }
    }
  }

  /**
   * Closes an unpaid card order's Stripe session and puts its stock back,
   * unless Stripe says it has been paid, in which case it is marked paid.
   */
  async function cancelUnpaid(payment: OrderPayment): Promise<void> {
    if (payment.order_status !== AWAITING_PAYMENT) return;
    const sessionId = payment.stripe_checkout_session_id;
    if (!sessionId) {
      await repository.releaseUnpaid({ orderId: payment.id });
      return;
    }
    if (!payments) return;
    try {
      let session = await payments.gateway.retrieveCheckoutSession(sessionId);
      if (session.status === 'open') {
        session = await payments.gateway.expireCheckoutSession(sessionId);
      }
      await reconcile(session);
    } catch (error) {
      // The session may have just been paid; its webhook decides.
      log('warn', 'card_payment_cancel_failed', {
        event: 'card_payment_cancel_failed',
        error: errorName(error),
      });
    }
  }

  /**
   * A customer going back from Stripe and checking out again would otherwise
   * leave the earlier order holding its stock until its session expires.
   * Orders still opening their session are left to finish.
   */
  async function cancelEarlierCardPayments(customerId: string): Promise<void> {
    const unpaid = await repository.findAwaitingPayment(customerId);
    for (const payment of unpaid) {
      if (payment.stripe_checkout_session_id) {
        await cancelUnpaid(payment);
      }
    }
  }

  return {
    getAccount,
    getOrder,

    listDeliveryOptions(): readonly DeliveryOption[] {
      return DELIVERY_OPTIONS;
    },

    listPaymentMethods(): PaymentMethod[] {
      return payments ? ['credit', 'card'] : ['credit'];
    },

    async placeOrder(
      customerId: string,
      input: CreateOrderInput,
    ): Promise<PlacedOrderResult> {
      const delivery = findDeliveryOption(input.deliveryOption);
      // The request schema only accepts known options, so this cannot happen.
      if (!delivery) {
        throw new Error(`Unknown delivery option: ${input.deliveryOption}`);
      }
      if (input.paymentMethod === 'card' && !payments) {
        throw new CardPaymentUnavailableError();
      }
      // Releasing held stock first lets the new order buy the last items, but a
      // slow Stripe must never hold up the order itself.
      await Promise.race([
        cancelEarlierCardPayments(customerId).catch((error: unknown) => {
          log('warn', 'earlier_card_payments_not_cancelled', {
            event: 'earlier_card_payments_not_cancelled',
            error: errorName(error),
          });
        }),
        delay(EARLIER_PAYMENTS_WAIT_MS),
      ]);
      const { order, creditBalancePence } = await repository.create(
        customerId,
        input,
        delivery,
      );
      const response = toOrderResponse(order);
      if (input.paymentMethod !== 'card' || !payments) {
        return { order: response, creditBalancePence };
      }
      const checkoutUrl = await startCardPayment(payments, response);
      return { order: response, creditBalancePence, checkoutUrl };
    },

    /** Asks Stripe about an unpaid card order, then returns the order. */
    async refreshPayment(
      customerId: string,
      orderId: string,
    ): Promise<OrderResult> {
      const payment = await repository.findPaymentForCustomer(
        orderId,
        customerId,
      );
      if (!payment) {
        throw new OrderNotFoundError();
      }
      const sessionId = payment.stripe_checkout_session_id;
      if (payments && payment.order_status === AWAITING_PAYMENT && sessionId) {
        try {
          await reconcile(
            await payments.gateway.retrieveCheckoutSession(sessionId),
          );
        } catch (error) {
          // The webhook will still update the order once Stripe is reachable.
          log('warn', 'card_payment_refresh_failed', {
            event: 'card_payment_refresh_failed',
            error: errorName(error),
          });
        }
      }
      return getOrder(customerId, orderId);
    },

    /**
     * The customer left Stripe Checkout without paying: closes the session so
     * it can no longer be paid, and puts the reserved stock back.
     */
    async cancelPayment(
      customerId: string,
      orderId: string,
    ): Promise<OrderResult> {
      const payment = await repository.findPaymentForCustomer(
        orderId,
        customerId,
      );
      if (!payment) {
        throw new OrderNotFoundError();
      }
      await cancelUnpaid(payment);
      return getOrder(customerId, orderId);
    },

    /** Applies a verified Stripe webhook event; unknown events are ignored. */
    async handleWebhook(payload: Buffer, signature: string): Promise<void> {
      if (!payments) {
        throw new InvalidWebhookSignatureError();
      }
      let event: ReturnType<PaymentGateway['parseWebhookEvent']>;
      try {
        event = payments.gateway.parseWebhookEvent(payload, signature);
      } catch {
        throw new InvalidWebhookSignatureError();
      }
      if (!event.session) return;
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
        case 'checkout.session.expired':
          await reconcile(event.session);
          return;
        case 'checkout.session.async_payment_failed':
          if (await repository.releaseUnpaid({ sessionId: event.session.id })) {
            log('info', 'card_payment_failed', {
              event: 'card_payment_failed',
            });
          }
          return;
      }
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;
