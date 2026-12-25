import { z } from 'zod';

export const UpsertCourierBody = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(9).max(20),
  vehicle: z.string().trim().max(80).optional(),
  active: z.boolean().optional(),
});

export type UpsertCourierBody = z.output<typeof UpsertCourierBody>;

export const PatchCourierBody = UpsertCourierBody.partial();
export type PatchCourierBody = z.output<typeof PatchCourierBody>;
