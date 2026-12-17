import type { Request, Response } from 'express';
import { log } from '../logger';
import { validateRequest } from '../middleware/validateRequest';
import {
  discountQuoteSchema,
  OrderParamsSchema,
  orderSchema,
} from '../models/order_model';
import type { OrderService } from '../service/order_service';

// The signed-in user always comes from the verified token (res.locals.userId),
// never from the request body.
export function createOrderController(service: OrderService) {
  return {
    getAccount: async (_req: Request, res: Response) => {
      const account = await service.getAccount(res.locals.userId);
      res.status(200).json({ account });
    },
    getDeliveryOptions: (_req: Request, res: Response) => {
      res.status(200).json({ deliveryOptions: service.listDeliveryOptions() });
    },
    getPaymentMethods: (_req: Request, res: Response) => {
      res.status(200).json({ paymentMethods: service.listPaymentMethods() });
    },
    quoteDiscount: async (req: Request, res: Response) => {
      const input = validateRequest(discountQuoteSchema, req.body);
      res
        .status(200)
        .json(await service.quoteDiscount(res.locals.userId, input));
    },
    placeOrder: async (req: Request, res: Response) => {
      const input = validateRequest(orderSchema, req.body);
      const result = await service.placeOrder(res.locals.userId, input);
      log('info', 'order_placed', {
        event: 'order_placed',
        paymentMethod: input.paymentMethod,
        correlationId: res.locals.correlationId,
      });
      res.status(201).location(`/api/orders/${result.order.id}`).json(result);
    },
    getOrder: async (req: Request, res: Response) => {
      const { orderId } = validateRequest(OrderParamsSchema, req.params);
      res.status(200).json(await service.getOrder(res.locals.userId, orderId));
    },
    refreshPayment: async (req: Request, res: Response) => {
      const { orderId } = validateRequest(OrderParamsSchema, req.params);
      res
        .status(200)
        .json(await service.refreshPayment(res.locals.userId, orderId));
    },
    cancelPayment: async (req: Request, res: Response) => {
      const { orderId } = validateRequest(OrderParamsSchema, req.params);
      res
        .status(200)
        .json(await service.cancelPayment(res.locals.userId, orderId));
    },
    /** Needs the raw body: Stripe signs the exact bytes it sent. */
    receiveStripeWebhook: async (req: Request, res: Response) => {
      const signature = req.headers['stripe-signature'];
      await service.handleWebhook(
        Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
        typeof signature === 'string' ? signature : '',
      );
      res.status(200).json({ received: true });
    },
  };
}
