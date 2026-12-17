import type { Request, Response } from 'express';
import type { WheelService } from '../service/wheel_service';

export function createWheelController(service: WheelService) {
  return {
    getWheelStatus: async (_req: Request, res: Response) => {
      const result = await service.getWheelStatus(res.locals.userId);
      res.status(200).json(result);
    },

    spinWheel: async (_req: Request, res: Response) => {
      const result = await service.spinWheel(res.locals.userId);

      res.status(200).json(result);
    },
  };
}
