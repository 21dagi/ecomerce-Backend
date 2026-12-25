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
});

export type PatchSettingsBody = z.output<typeof PatchSettingsBody>;
