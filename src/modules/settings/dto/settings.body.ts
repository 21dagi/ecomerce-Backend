import { z } from 'zod';

export const PatchSettingsBody = z.object({
  storeName: z.string().trim().min(1).max(80).optional(),
  supportEmail: z.string().trim().email().max(160).optional(),
  supportPhone: z.string().trim().min(8).max(20).optional(),
  pickupNote: z.string().trim().min(1).max(200).optional(),
  smsProvider: z.string().trim().min(1).max(80).optional(),
  orderSms: z.string().trim().min(1).max(400).optional(),
  paymentSms: z.string().trim().min(1).max(400).optional(),
  dispatchSms: z.string().trim().min(1).max(400).optional(),
  telegram: z.string().trim().max(200).optional(),
  whatsapp: z.string().trim().max(200).optional(),
  /** Time to pay for a new order, from 30 minutes to 7 days. */
  reservationMinutes: z.number().int().min(30).max(10_080).optional(),
  /** Time checkout keeps the stock. Null: the same as the time to pay. */
  checkoutHoldMinutes: z
    .number()
    .int()
    .min(5)
    .max(10_080)
    .nullable()
    .optional(),
  maxUnpaidOrders: z.number().int().min(1).max(50).optional(),
});

export type PatchSettingsBody = z.output<typeof PatchSettingsBody>;
