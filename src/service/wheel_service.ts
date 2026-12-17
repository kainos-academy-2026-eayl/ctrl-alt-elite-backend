import * as crypto from 'node:crypto';
import { ConflictError } from '../errors/appErrors';
import { WheelPrize, type WheelReward } from '../generated/prisma/client';
import type { WheelRepository } from '../repo/wheel_repository';

const REWARD_DURATION_MS = 10 * 60 * 1000;

const PRIZES = Object.values(WheelPrize);

interface ActiveReward {
  status: 'ACTIVE';
  prize: WheelPrize;
  code: string;
  expiresAt: string;
}

export type WheelStatus =
  | ActiveReward
  | { status: 'READY' }
  | { status: 'RESERVED' }
  | { status: 'REDEEMED' };

function generatePrize(): WheelPrize {
  const index = crypto.randomInt(PRIZES.length);
  const prize = PRIZES[index];

  if (prize === undefined) {
    throw new Error('Unable to generate a wheel prize.');
  }

  return prize;
}

function generateDiscountCode(): string {
  const randomPart = crypto.randomBytes(16).toString('hex').toUpperCase();

  // Return 'SPIN-' joined to randomPart here
  return `SPIN-${randomPart}`;
}

function toActiveReward(reward: WheelReward): ActiveReward {
  return {
    status: 'ACTIVE',
    prize: reward.prize,
    code: reward.code,
    expiresAt: reward.expiresAt.toISOString(),
  };
}

export function createWheelService(repository: WheelRepository) {
  async function getWheelStatus(customerId: string): Promise<WheelStatus> {
    const reward = await repository.findByCustomerId(customerId);

    if (!reward) {
      return { status: 'READY' };
    }

    if (reward.redeemedAt !== null) {
      return { status: 'REDEEMED' };
    }

    if (reward.orderId !== null) {
      return { status: 'RESERVED' };
    }

    if (reward.expiresAt.getTime() <= Date.now()) {
      return { status: 'READY' };
    }

    return toActiveReward(reward);
  }

  async function spinWheel(customerId: string): Promise<ActiveReward> {
    const currentStatus = await getWheelStatus(customerId);

    if (currentStatus.status === 'REDEEMED') {
      throw new ConflictError('You have already redeemed your wheel discount.');
    }

    if (currentStatus.status === 'RESERVED') {
      throw new ConflictError(
        'Your discount is reserved for an existing order.',
      );
    }

    if (currentStatus.status === 'ACTIVE') {
      return currentStatus;
    }

    const issuedAt = new Date();

    const expiresAt = new Date(issuedAt.getTime() + REWARD_DURATION_MS);

    const reward = await repository.saveSpin(customerId, {
      prize: generatePrize(),
      code: generateDiscountCode(),
      issuedAt,
      expiresAt,
    });

    return toActiveReward(reward);
  }

  return {
    getWheelStatus,
    spinWheel,
  };
}

export type WheelService = ReturnType<typeof createWheelService>;
