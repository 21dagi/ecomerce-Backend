import { z } from 'zod';

const optionalText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

export const NAV_KINDS = [
  'child',
  'recommended',
  'brand',
  'section_item',
] as const;

export const CreateCategoryNavBody = z.object({
  kind: z.enum(NAV_KINDS),
  label: z.string().trim().min(1).max(120),
  sectionTitle: optionalText(80),
  blurb: optionalText(240),
  query: optionalText(160),
  href: optionalText(300),
  imageMediaId: z.uuid().nullable().optional(),
  brandId: z.uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});
export type CreateCategoryNavBody = z.output<typeof CreateCategoryNavBody>;

export const PatchCategoryNavBody = CreateCategoryNavBody.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);
export type PatchCategoryNavBody = z.output<typeof PatchCategoryNavBody>;
