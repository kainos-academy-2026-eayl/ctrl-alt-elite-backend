import { z } from 'zod';
import type {
  Prisma,
  PrismaClient,
  WheelPrize,
} from '../generated/prisma/client';

/** Prices are fixed here so the frontend can never choose its own. */
export const DELIVERY_OPTIONS = [
  {
    id: 'standard',
    kind: 'delivery',
    name: 'Standard delivery',
    description: '3–5 working days',
    pricePence: 0,
  },
  {
    id: 'express',
    kind: 'delivery',
    name: 'Express delivery',
    description: '1–2 working days',
    pricePence: 499,
  },
  {
    id: 'collection-1',
    kind: 'collection',
    name: 'Collection point',
    description: '0.5 miles away',
    pricePence: 0,
  },
  {
    id: 'collection-2',
    kind: 'collection',
    name: 'Collection point',
    description: '1.2 miles away',
    pricePence: 0,
  },
  {
    id: 'collection-3',
    kind: 'collection',
    name: 'Collection point',
    description: '2.4 miles away',
    pricePence: 0,
  },
] as const;

export type DeliveryOption = (typeof DELIVERY_OPTIONS)[number];
export type DeliveryOptionId = DeliveryOption['id'];

const deliveryOptionIds = DELIVERY_OPTIONS.map((option) => option.id) as [
  DeliveryOptionId,
  ...DeliveryOptionId[],
];

export function findDeliveryOption(id: string): DeliveryOption | undefined {
  return DELIVERY_OPTIONS.find((option) => option.id === id);
}

export const PAYMENT_METHODS = ['credit', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Card orders hold their stock in this status until Stripe confirms payment. */
export const AWAITING_PAYMENT = 'AWAITING_PAYMENT';
/** The status of a paid order that is ready to be fulfilled. */
export const PAID_ORDER_STATUS = 'PENDING';

const UK_POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/;
const PHONE_CHARACTERS = /^[\d\s+().-]+$/;
// UK numbers in national form: 01 has 9 or 10 digits after the 0, 08 has 9
// or 10, and 02, 03, 07 and 09 have 10.
const UK_PHONE = /^0(?:1\d{8,9}|[2379]\d{9}|8\d{8,9})$/;
const PHONE_MESSAGE = 'Enter a valid UK phone number.';

/** "+44 (0)7700 900-123" becomes "07700900123". */
function toNationalPhone(phone: string): string {
  return phone
    .replace(/^\s*\+44\s*\(0\)/, '+44')
    .replace(/[\s().-]/g, '')
    .replace(/^(?:\+44|0044)/, '0');
}

function requiredText(label: string, max: number) {
  const message = `${label} is required and must be at most ${max} characters.`;
  return z.string({ error: message }).trim().min(1, message).max(max, message);
}

const orderItemSchema = z.strictObject({
  productId: z.string().uuid(),
  quantity: z.number().int().positive().safe(),
});

const customerSchema = z.strictObject({
  firstName: requiredText('First name', 100),
  lastName: requiredText('Last name', 100),
  email: z
    .string({ error: 'Enter a valid email address.' })
    .trim()
    .max(254, 'Enter a valid email address.')
    .pipe(z.email({ error: 'Enter a valid email address.' })),
  phone: z
    .string({ error: PHONE_MESSAGE })
    .max(20, PHONE_MESSAGE)
    .regex(PHONE_CHARACTERS, PHONE_MESSAGE)
    .transform(toNationalPhone)
    .pipe(z.string().regex(UK_PHONE, PHONE_MESSAGE)),
});

const addressSchema = z.strictObject({
  line1: requiredText('Address line 1', 100),
  line2: z
    .string()
    .trim()
    .max(100, 'Address line 2 must be at most 100 characters.')
    .optional()
    .transform((line2) => line2 || undefined),
  town: requiredText('Town or city', 60),
  postcode: z
    .string({ error: 'Enter a valid UK postcode.' })
    .transform((postcode) => postcode.trim().toUpperCase())
    .pipe(z.string().regex(UK_POSTCODE, 'Enter a valid UK postcode.'))
    .transform((postcode) => postcode.replace(UK_POSTCODE, '$1 $2')),
});

export const discountQuoteSchema = z.strictObject({
  items: z
    .array(orderItemSchema)
    .nonempty()
    .refine(
      (items) =>
        new Set(items.map((item) => item.productId)).size === items.length,
      { message: 'Each product may appear only once.' },
    ),
  deliveryOption: z.enum(deliveryOptionIds, {
    error: 'Choose a delivery option.',
  }),
  discountCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^SPIN-[A-F0-9]{32}$/, 'Enter a valid Spin to win code.'),
});

export const orderSchema = discountQuoteSchema
  .partial({ discountCode: true })
  .extend({
    customer: customerSchema,
    address: addressSchema,
    paymentMethod: z
      .enum(PAYMENT_METHODS, { error: 'Choose a payment method.' })
      .default('credit'),
    confirmedTotalPence: z.int().nonnegative().optional(),
  });

export const OrderParamsSchema = z.object({
  orderId: z.uuid({ error: 'Order id must be a valid UUID.' }),
});

export const orderSelect = {
  id: true,
  order_total: true,
  order_status: true,
  createdAt: true,
  first_name: true,
  last_name: true,
  email: true,
  phone: true,
  address_line1: true,
  address_line2: true,
  town: true,
  postcode: true,
  delivery_option: true,
  delivery_price_pence: true,
  payment_method: true,
  products: {
    select: {
      product_id: true,
      amount: true,
      unit_price_pence: true,
      product: { select: { name: true } },
    },
    orderBy: { product: { name: 'asc' } },
  },
} as const satisfies Prisma.orderSelect;

export const accountSelect = {
  firstName: true,
  lastName: true,
  email: true,
  creditBalancePence: true,
} as const satisfies Prisma.UserSelect;

/** The payment state of an order, which is never sent to the browser. */
export const orderPaymentSelect = {
  id: true,
  order_status: true,
  payment_method: true,
  stripe_checkout_session_id: true,
} as const satisfies Prisma.orderSelect;

export type CreateOrderInput = z.infer<typeof orderSchema>;
export type DiscountQuoteInput = z.infer<typeof discountQuoteSchema>;

export type OrderPayment = Prisma.orderGetPayload<{
  select: typeof orderPaymentSelect;
}>;

export type Order = Prisma.orderGetPayload<{
  select: typeof orderSelect;
}>;

export type Account = Prisma.UserGetPayload<{ select: typeof accountSelect }>;

export type OrderDatabase = Pick<
  PrismaClient,
  '$transaction' | 'order' | 'user' | 'product' | 'wheelReward'
>;

export interface OrderItemResponseDto {
  productId: string;
  name: string;
  unitPricePence: number;
  quantity: number;
  lineTotalPence: number;
}

export interface OrderResponseDto {
  id: string;
  status: string;
  createdAt: string;
  items: OrderItemResponseDto[];
  itemsTotalPence: number;
  deliveryPricePence: number;
  discountPence?: number;
  totalPence: number;
  paymentMethod: PaymentMethod;
  delivery: { id: string; name: string; description: string } | null;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  address: {
    line1: string;
    line2: string | null;
    town: string;
    postcode: string;
  };
}

// Prices are stored in pounds; rounding avoids float drift like 0.29 * 100.
export function toPence(pounds: number): number {
  return Math.round(pounds * 100);
}

const percentages = {
  PERCENT_10: 10,
  PERCENT_15: 15,
  PERCENT_20: 20,
  PERCENT_25: 25,
  PERCENT_30: 30,
} satisfies Record<Exclude<WheelPrize, 'FREE_DELIVERY'>, number>;

export function itemDiscountPence(
  prize: Exclude<WheelPrize, 'FREE_DELIVERY'>,
  itemsTotalPence: number,
): number {
  return Math.round((itemsTotalPence * percentages[prize]) / 100);
}

export function toOrderResponse(order: Order): OrderResponseDto {
  const items = order.products.map((line) => ({
    productId: line.product_id,
    name: line.product.name,
    unitPricePence: line.unit_price_pence,
    quantity: line.amount,
    lineTotalPence: line.unit_price_pence * line.amount,
  }));
  const delivery = order.delivery_option
    ? findDeliveryOption(order.delivery_option)
    : undefined;
  const itemsTotalPence = items.reduce(
    (sum, item) => sum + item.lineTotalPence,
    0,
  );
  const totalPence = toPence(order.order_total);
  // The order snapshots the original prices and the net total. These survive
  // cancellation even when the reward is released and later replaced.
  const discountPence =
    itemsTotalPence + order.delivery_price_pence - totalPence;
  return {
    id: order.id,
    status: order.order_status,
    createdAt: order.createdAt.toISOString(),
    items,
    itemsTotalPence,
    deliveryPricePence: order.delivery_price_pence,
    ...(discountPence > 0 ? { discountPence } : {}),
    totalPence,
    paymentMethod: order.payment_method === 'CARD' ? 'card' : 'credit',
    delivery: delivery
      ? {
          id: delivery.id,
          name: delivery.name,
          description: delivery.description,
        }
      : null,
    customer: {
      firstName: order.first_name ?? '',
      lastName: order.last_name ?? '',
      email: order.email ?? '',
      phone: order.phone ?? '',
    },
    address: {
      line1: order.address_line1 ?? '',
      line2: order.address_line2,
      town: order.town ?? '',
      postcode: order.postcode ?? '',
    },
  };
}
