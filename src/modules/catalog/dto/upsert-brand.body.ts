import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined ? undefined : value));

const websiteField = z
  .string()
  .trim()
  .max(300)
  .refine(
    (value) => value === '' || /^https?:\/\//i.test(value),
    'must be an http(s) address',
  );

export const CreateBrandBody = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(160).optional(),
  logoMediaId: z.uuid().nullable().optional(),
  logoUrl: z.string().trim().max(500).nullable().optional(),
  website: websiteField.optional(),
  country: optionalText(80),
  description: optionalText(2000),
  status: z.enum(['active', 'hidden']).optional(),
  featured: z.boolean().optional(),
});
export type CreateBrandBody = z.output<typeof CreateBrandBody>;

export const PatchBrandBody = CreateBrandBody.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);
export type PatchBrandBody = z.output<typeof PatchBrandBody>;
