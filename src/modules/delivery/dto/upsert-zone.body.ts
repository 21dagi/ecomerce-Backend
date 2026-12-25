import { z } from 'zod';

const money = z.union([z.string(), z.number()]).transform((value) => String(value));

export const UpsertZoneBody = z.object({
  name: z.string().trim().min(1).max(80),
  region: z.string().trim().min(1).max(80).optional(),
  feeEtb: money,
  estimatedDays: z.coerce.number().int().min(0).max(60).optional(),
  codAllowed: z.boolean().optional(),
  isPickup: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const PatchZoneBody = UpsertZoneBody.partial();

export type UpsertZoneBody = z.output<typeof UpsertZoneBody>;
export type PatchZoneBody = z.output<typeof PatchZoneBody>;
