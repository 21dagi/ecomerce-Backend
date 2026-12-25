import { z } from 'zod';

const expectedItem = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(999),
  unitPriceEtb: z.string().trim().min(1),
});

export const CheckoutBody = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(9).max(20),
  zoneId: z.uuid(),
  address: z.string().trim().max(240).optional(),
  discountCode: z.string().trim().max(40).optional(),
  paymentMethod: z
    .enum(['CHAPA', 'TELEBIRR', 'CBE', 'BANK_TRANSFER', 'COD'])
    .default('CHAPA'),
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
});

export type CheckoutBody = z.output<typeof CheckoutBody>;
