import { z } from 'zod';

const date = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

export const UpsertWarrantyBody = z.object({
  serial: z.string().trim().min(1).max(80),
  orderNumber: z.string().trim().max(40).optional(),
  productName: z.string().trim().min(1).max(200),
  customerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  startsOn: date,
  endsOn: date,
});

export const PatchWarrantyBody = UpsertWarrantyBody.partial();

export const WarrantySerialParam = z.string().trim().min(1).max(80);

export type UpsertWarrantyBody = z.output<typeof UpsertWarrantyBody>;
export type PatchWarrantyBody = z.output<typeof PatchWarrantyBody>;
