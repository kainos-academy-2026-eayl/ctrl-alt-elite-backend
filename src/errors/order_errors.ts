import { ConflictError, NotFoundError, ValidationError } from './appErrors';

export class OrderValidationError extends ValidationError {
  constructor() {
    super([
      {
        field: 'items',
        message: 'Please provide valid order details.',
      },
    ]);
  }
}

export class OrderProductNotFoundError extends NotFoundError {
  constructor() {
    super('One or more products were not found.');
  }
}

export class InsufficientStockError extends ConflictError {
  constructor() {
    super('Insufficient stock for one or more products.');
  }
}

export class DiscountCodeError extends ConflictError {
  constructor(
    readonly reason:
      | 'DISCOUNT_UNAVAILABLE'
      | 'DELIVERY_ALREADY_FREE' = 'DISCOUNT_UNAVAILABLE',
  ) {
    super(
      reason === 'DELIVERY_ALREADY_FREE'
        ? 'Delivery is already free. Choose express delivery to use this code.'
        : 'This discount code is invalid, expired or unavailable.',
    );
  }
}

function formatPounds(pence: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(pence / 100);
}

export class InsufficientCreditError extends ConflictError {
  constructor(balancePence: number, totalPence: number) {
    super(
      `Your credit balance of ${formatPounds(balancePence)} is not enough to pay ${formatPounds(totalPence)}.`,
    );
  }
}

export class OrderNotFoundError extends NotFoundError {
  constructor() {
    super('Order not found.');
  }
}

export class AccountNotFoundError extends NotFoundError {
  constructor() {
    super('Account not found.');
  }
}

/**
 * Card payment could not start, so nothing was ordered. A conflict (409)
 * lets the customer try again or choose their credit balance instead.
 */
export class CardPaymentUnavailableError extends ConflictError {
  constructor() {
    super(
      'Card payments are not available right now. Please try again later or pay from your credit balance.',
    );
  }
}

export class InvalidWebhookSignatureError extends ValidationError {
  constructor() {
    super([
      {
        field: 'stripe-signature',
        message: 'The webhook signature could not be verified.',
      },
    ]);
  }
}
