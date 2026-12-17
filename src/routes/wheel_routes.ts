import express, { type RequestHandler } from 'express';
import { createWheelController } from '../controllers/wheel_controller';
import { noStore } from '../middleware/no_store';
import { requireJson } from '../middleware/requireJson';
import type { WheelService } from '../service/wheel_service';

export function createWheelRouter(
  service: WheelService,
  requireCustomer: RequestHandler,
) {
  const router = express.Router();
  const controller = createWheelController(service);

  router.use(noStore, requireCustomer);

  router.get('/', controller.getWheelStatus);

  router.post('/spins', requireJson, controller.spinWheel);

  return router;
}
