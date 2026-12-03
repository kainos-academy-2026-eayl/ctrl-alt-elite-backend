import {
  AccountNotFoundError,
  InsufficientCreditError,
  InsufficientStockError,
  OrderProductNotFoundError,
} from '../errors/order_errors';
import type {
  Account,
  CreateOrderInput,
  DeliveryOption,
  Order,
  OrderDatabase,
  OrderPayment,
} from '../models/order_model';
import {
  AWAITING_PAYMENT,
  accountSelect,
  orderPaymentSelect,
  orderSelect,
  PAID_ORDER_STATUS,
  toPence,
} from '../models/order_model';

export interface PlacedOrder {
  order: Order;
  creditBalancePence: number;
}

export function createOrderRepository(database: OrderDatabase) {
  return {
    /**
     * Places the whole order or nothing: if any product is missing or short of
     * stock, or the customer's credit cannot cover the total, the transaction
     * rolls back every stock and credit change. Card orders reserve the stock
     * and wait for payment instead of charging credit.
     */
    async create(
      customerId: string,
      input: CreateOrderInput,
      delivery: DeliveryOption,
    ): Promise<PlacedOrder> {
      return database.$transaction(async (tx) => {
        // A consistent product order reduces the risk of deadlocks.
        const sortedItems = [...input.items].sort((a, b) =>
          a.productId.localeCompare(b.productId),
        );
        const products = await tx.product.findMany({
          where: { id: { in: sortedItems.map((item) => item.productId) } },
          select: { id: true, price: true, stock: true },
        });

        let itemsTotalPence = 0;
        const lines = sortedItems.map((item) => {
          const product = products.find(
            (candidate) => candidate.id === item.productId,
          );
          if (!product) {
            throw new OrderProductNotFoundError();
          }
          if (item.quantity > product.stock) {
            throw new InsufficientStockError();
          }
          const unitPricePence = toPence(product.price);
          itemsTotalPence += unitPricePence * item.quantity;
          return { ...item, unitPricePence };
        });

        // The stock check above can be out of date by now; this guarded
        // decrement is the final authority when two orders race.
        for (const line of lines) {
          const result = await tx.product.updateMany({
            where: { id: line.productId, stock: { gte: line.quantity } },
            data: { stock: { decrement: line.quantity } },
          });
          if (result.count !== 1) {
            throw new InsufficientStockError();
          }
        }

        const totalPence = itemsTotalPence + delivery.pricePence;
        // Card orders are paid later through Stripe, so credit is untouched.
        const isCard = input.paymentMethod === 'card';
        const charged = isCard
          ? { count: 1 }
          : await tx.user.updateMany({
              where: {
                id: customerId,
                creditBalancePence: { gte: totalPence },
              },
              data: { creditBalancePence: { decrement: totalPence } },
            });
        const customer = await tx.user.findUnique({
          where: { id: customerId },
          select: { creditBalancePence: true },
        });
        if (!customer && isCard) {
          throw new AccountNotFoundError();
        }
        if (charged.count !== 1 || !customer) {
          throw new InsufficientCreditError(
            customer?.creditBalancePence ?? 0,
            totalPence,
          );
        }

        const order = await tx.order.create({
          data: {
            customerId,
            order_total: totalPence / 100,
            order_status: isCard ? AWAITING_PAYMENT : PAID_ORDER_STATUS,
            payment_method: isCard ? 'CARD' : 'CREDIT',
            first_name: input.customer.firstName,
            last_name: input.customer.lastName,
            email: input.customer.email,
            phone: input.customer.phone,
            address_line1: input.address.line1,
            address_line2: input.address.line2 ?? null,
            town: input.address.town,
            postcode: input.address.postcode,
            delivery_option: delivery.id,
            delivery_price_pence: delivery.pricePence,
            products: {
              create: lines.map((line) => ({
                product_id: line.productId,
                amount: line.quantity,
                unit_price_pence: line.unitPricePence,
              })),
            },
          },
          select: orderSelect,
        });

        return { order, creditBalancePence: customer.creditBalancePence };
      });
    },

    /** Only the customer who placed an order can see it. */
    findForCustomer(
      orderId: string,
      customerId: string,
    ): Promise<Order | null> {
      return database.order.findFirst({
        where: { id: orderId, customerId },
        select: orderSelect,
      });
    },

    findPaymentForCustomer(
      orderId: string,
      customerId: string,
    ): Promise<OrderPayment | null> {
      return database.order.findFirst({
        where: { id: orderId, customerId },
        select: orderPaymentSelect,
      });
    },

    /** The customer's card orders that are still waiting for payment. */
    findAwaitingPayment(customerId: string): Promise<OrderPayment[]> {
      return database.order.findMany({
        where: { customerId, order_status: AWAITING_PAYMENT },
        select: orderPaymentSelect,
      });
    },

    findPaymentBySession(sessionId: string): Promise<OrderPayment | null> {
      return database.order.findUnique({
        where: { stripe_checkout_session_id: sessionId },
        select: orderPaymentSelect,
      });
    },

    async attachCheckoutSession(
      orderId: string,
      sessionId: string,
    ): Promise<void> {
      await database.order.update({
        where: { id: orderId },
        data: { stripe_checkout_session_id: sessionId },
      });
    },

    /**
     * Moves an unpaid card order to the paid status. Returns false if it was
     * already paid or cancelled, so repeated Stripe events change nothing.
     */
    async markPaid(sessionId: string): Promise<boolean> {
      const result = await database.order.updateMany({
        where: {
          stripe_checkout_session_id: sessionId,
          order_status: AWAITING_PAYMENT,
        },
        data: { order_status: PAID_ORDER_STATUS },
      });
      return result.count === 1;
    },

    /**
     * Cancels an unpaid card order and puts its reserved stock back. Returns
     * false, changing nothing, if the order is no longer awaiting payment.
     */
    async releaseUnpaid(
      match: { orderId: string } | { sessionId: string },
    ): Promise<boolean> {
      const where =
        'orderId' in match
          ? { id: match.orderId }
          : { stripe_checkout_session_id: match.sessionId };
      return database.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: { ...where, order_status: AWAITING_PAYMENT },
          select: {
            id: true,
            products: { select: { product_id: true, amount: true } },
          },
        });
        if (!order) return false;
        // The status guard makes sure only one caller restores the stock.
        const cancelled = await tx.order.updateMany({
          where: { id: order.id, order_status: AWAITING_PAYMENT },
          data: { order_status: 'CANCELLED' },
        });
        if (cancelled.count !== 1) return false;
        const lines = [...order.products].sort((a, b) =>
          a.product_id.localeCompare(b.product_id),
        );
        for (const line of lines) {
          await tx.product.update({
            where: { id: line.product_id },
            data: { stock: { increment: line.amount } },
          });
        }
        return true;
      });
    },

    findAccount(userId: string): Promise<Account | null> {
      return database.user.findUnique({
        where: { id: userId },
        select: accountSelect,
      });
    },
  };
}

export type OrderRepository = ReturnType<typeof createOrderRepository>;
