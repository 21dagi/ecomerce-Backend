import { z } from 'zod';
import { PointBody } from '../../locations/dto/point.body.js';
import { BuyNowItem } from '../../stock-holds/dto/buy-now-item.js';

const expectedItem = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(999),
  unitPriceEtb: z.string().trim().min(1),
});

export const CheckoutBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(9).max(20),
    /** Collect in person at this point. */
    zoneId: z.uuid().optional(),
    /** Deliver to this place. */
    placeId: z.uuid().optional(),
    /** Deliver to this exact point, for example the phone's location. */
    point: PointBody.optional(),
    /** Order this instead of the cart. */
    buyNow: BuyNowItem.optional(),
    /** Building, floor or landmark. Needed for a delivery. */
    address: z.string().trim().max(240).optional(),
    /** The delivery fee the customer saw. */
    expectedDeliveryFeeEtb: z
      .string()
      .trim()
      .regex(/^\d{1,8}(\.\d{1,2})?$/)
      .optional(),
    discountCode: z.string().trim().max(40).optional(),
    /**
     * `pre`: pay within the payment window. `post`: pay at handover.
     * Left out, it follows the method: `post` for COD, otherwise `pre`.
     */
    paymentTiming: z.enum(['pre', 'post']).optional(),
    /** Left out for `pre`, the order is placed now and paid from its own page. */
    paymentMethod: z
      .enum(['CHAPA', 'TELEBIRR', 'CBE', 'BANK_TRANSFER', 'COD'])
      .optional(),
    locale: z.enum(['en', 'am', 'om']).optional(),
    expectedItems: z.array(expectedItem).max(100).optional(),
    attribution: z
      .object({
        campaign: z.string().trim().max(80).optional(),
        source: z.string().trim().max(80).optional(),
        medium: z.string().trim().max(80).optional(),
        content: z.string().trim().max(80).optional(),
        landing: z.string().trim().max(500).optional(),
      })
      .optional(),
  })
  .superRefine((body, ctx) => {
    const { zoneId, placeId, point } = body;
    if ([zoneId, placeId, point].filter(Boolean).length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['placeId'],
        message: 'Choose where to deliver, or collect in person.',
      });
    }
    const { paymentTiming: timing, paymentMethod: method } = body;
    if (!timing || !method) return;
    if ((timing === 'post') !== (method === 'COD')) {
      ctx.addIssue({
        code: 'custom',
        path: ['paymentMethod'],
        message:
          timing === 'post'
            ? 'Pay on delivery orders are paid in cash.'
            : 'Choose an online or bank payment method.',
      });
    }
  });

export type CheckoutBody = z.output<typeof CheckoutBody>;
