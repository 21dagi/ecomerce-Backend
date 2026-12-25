import { z } from 'zod';

export const EditDeliveryBody = z.object({
  customerName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(9).max(20),
  deliveryAddress: z.string().trim().min(1).max(240),
});

export type EditDeliveryBody = z.output<typeof EditDeliveryBody>;
