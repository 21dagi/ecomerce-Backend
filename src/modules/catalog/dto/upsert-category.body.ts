import { z } from 'zod';

const optionalText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

export const CreateCategoryBody = z.object({
  name: z.string().trim().min(1).max(120),
  nameAm: optionalText(120),
  nameOm: optionalText(120),
  shortLabel: optionalText(40),
  slug: z.string().trim().max(160).optional(),
  parentId: z.uuid().nullable().optional(),
  description: z.string().trim().max(2000).optional(),
  featuredImageMediaId: z.uuid().nullable().optional(),
  featuredTitle: optionalText(120),
  featuredHref: optionalText(300),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  status: z.enum(['active', 'hidden']).optional(),
  /** Same limits as the store default in settings. */
  paymentMinutes: z.number().int().min(30).max(10_080).nullable().optional(),
  attributeIds: z.array(z.uuid()).max(80).optional(),
  requiredOverrides: z
    .record(z.uuid(), z.boolean().nullable())
    .optional(),
});
export type CreateCategoryBody = z.output<typeof CreateCategoryBody>;

export const PatchCategoryBody = CreateCategoryBody.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);
export type PatchCategoryBody = z.output<typeof PatchCategoryBody>;
