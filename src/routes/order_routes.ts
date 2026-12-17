import express, { type RequestHandler } from 'express';
import { createOrderController } from '../controllers/order_controller';
import { noStore } from '../middleware/no_store';
import { requireJson } from '../middleware/requireJson';
import type { OrderService } from '../service/order_service';

export function createOrderRouter(
  service: OrderService,
  requireUser: RequestHandler,
  requireCustomer: RequestHandler,
) {
  const router = express.Router();
  const controller = createOrderController(service);

  router.get('/delivery-options', controller.getDeliveryOptions);
  router.get('/payment-methods', controller.getPaymentMethods);
  // Account and order details are personal, so they are never cached.
  router.get('/account', noStore, requireUser, controller.getAccount);
  router.post(
    '/orders/discount',
    noStore,
    requireCustomer,
    requireJson,
    controller.quoteDiscount,
  );
  router.post(
    '/orders',
    noStore,
    requireUser,
    requireJson,
    controller.placeOrder,
  );
  router.get('/orders/:orderId', noStore, requireUser, controller.getOrder);
  router.post(
    '/orders/:orderId/payment/refresh',
    noStore,
    requireUser,
    controller.refreshPayment,
  );
  router.post(
    '/orders/:orderId/payment/cancel',
    noStore,
    requireUser,
    controller.cancelPayment,
  );

  return router;
}

/** Mounted before the JSON body parser, which would discard the raw body. */
export function createStripeWebhookRouter(service: OrderService) {
  const router = express.Router();
  const controller = createOrderController(service);
  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '1mb' }),
    controller.receiveStripeWebhook,
  );
  return router;
}
