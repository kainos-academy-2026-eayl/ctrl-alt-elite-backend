import { ConflictError } from '../errors/appErrors';
import { DiscountCodeError } from '../errors/order_errors';
import {
  Prisma,
  type PrismaClient,
  type WheelReward,
} from '../generated/prisma/client';

type WheelDatabase = Pick<PrismaClient, 'wheelReward'>;

type NewSpin = Pick<WheelReward, 'prize' | 'code' | 'issuedAt' | 'expiresAt'>;

function availableReward(customerId: string, code: string, now: Date) {
  return {
    customerId,
    customer: { role: 'CUSTOMER' },
    code,
    expiresAt: { gt: now },
    redeemedAt: null,
    orderId: null,
  } satisfies Prisma.WheelRewardWhereInput;
}

export function createWheelRepository(database: WheelDatabase) {
  const rewards = database.wheelReward;

  return {
    findByCustomerId(customerId: string): Promise<WheelReward | null> {
      return rewards.findUnique({
        where: { customerId },
      });
    },

    async saveSpin(customerId: string, spin: NewSpin): Promise<WheelReward> {
      const { prize, code, issuedAt, expiresAt } = spin;
      const data = { prize, code, issuedAt, expiresAt };

      try {
        // Only replace expired, unused and unreserved rewards.
        const [replacement] = await rewards.updateManyAndReturn({
          where: {
            customerId,
            expiresAt: { lte: issuedAt },
            redeemedAt: null,
            orderId: null,
            code: { not: code },
          },
          data,
        });

        if (replacement) {
          return replacement;
        }

        return await rewards.create({
          data: {
            customerId,
            ...data,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictError(
            'Unable to issue a new reward. Refresh the wheel.',
          );
        }

        throw error;
      }
    },

    async getAvailablePrize(customerId: string, code: string, now: Date) {
      const reward = await rewards.findFirst({
        where: availableReward(customerId, code, now),
        select: { prize: true },
      });
      if (!reward) throw new DiscountCodeError();
      return reward.prize;
    },

    async reserveForOrder(
      customerId: string,
      code: string,
      orderId: string,
      now: Date,
    ): Promise<void> {
      const result = await rewards.updateMany({
        where: availableReward(customerId, code, now),
        data: { orderId },
      });

      if (result.count !== 1) {
        throw new DiscountCodeError();
      }
    },

    async redeemForOrder(orderId: string, paidAt: Date): Promise<boolean> {
      const result = await rewards.updateMany({
        where: {
          orderId,
          redeemedAt: null,
        },
        data: {
          redeemedAt: paidAt,
        },
      });

      return result.count === 1;
    },

    async releaseForOrder(orderId: string): Promise<boolean> {
      const result = await rewards.updateMany({
        where: {
          orderId,
          redeemedAt: null,
        },
        data: {
          orderId: null,
        },
      });

      return result.count === 1;
    },
  };
}

export type WheelRepository = ReturnType<typeof createWheelRepository>;
