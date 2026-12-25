import { z } from 'zod';

const dateOrEmpty = z
  .string()
  .trim()
  .regex(/^$|^\d{4}-\d{2}-\d{2}$/)
  .optional();

export const UpsertAdBody = z.object({
  name: z.string().trim().min(1).max(120),
  kicker: z.string().trim().max(160).optional(),
  headline: z.string().trim().min(1).max(200),
  body: z.string().trim().max(500).optional(),
  buttonLabel: z.string().trim().max(80).optional(),
  href: z.string().trim().max(300).optional(),
  imageMediaId: z.uuid().nullable().optional(),
  imageUrl: z.string().trim().max(500).optional(),
  status: z.enum(['live', 'paused', 'draft']).default('draft'),
  sort: z.coerce.number().int().min(1).max(10_000).optional(),
  startsOn: dateOrEmpty,
  endsOn: dateOrEmpty,
});

export const PatchAdBody = UpsertAdBody.partial();

export const ReorderAdsBody = z.object({
  ids: z.array(z.uuid()).min(1).max(50),
});

export type UpsertAdBody = z.output<typeof UpsertAdBody>;
export type PatchAdBody = z.output<typeof PatchAdBody>;
export type ReorderAdsBody = z.output<typeof ReorderAdsBody>;
