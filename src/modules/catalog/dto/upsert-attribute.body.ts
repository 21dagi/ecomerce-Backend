import { z } from 'zod';

const optionValue = z.string().trim().min(1).max(80);

export const CreateAttributeBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: z.string().trim().max(160).optional(),
    type: z.enum(['text', 'number', 'select', 'boolean']),
    unit: z.string().trim().max(24).optional(),
    options: z.array(optionValue).max(80).optional(),
    required: z.boolean().optional(),
    filterable: z.boolean().optional(),
    categoryIds: z.array(z.uuid()).max(200).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'select' && (value.options?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Add at least one option',
      });
    }
  });
export type CreateAttributeBody = z.output<typeof CreateAttributeBody>;

export const PatchAttributeBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    slug: z.string().trim().max(160).optional(),
    type: z.enum(['text', 'number', 'select', 'boolean']).optional(),
    unit: z.string().trim().max(24).optional(),
    options: z.array(optionValue).max(80).optional(),
    required: z.boolean().optional(),
    filterable: z.boolean().optional(),
    categoryIds: z.array(z.uuid()).max(200).optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    'at least one field is required',
  );
export type PatchAttributeBody = z.output<typeof PatchAttributeBody>;
