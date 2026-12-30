import { z } from 'zod';
import { toMoney } from '../../../common/money/etb.js';

const moneyField = z.union([z.string(), z.number()]).transform((value, ctx) => {
  try {
    const money = toMoney(value);
    if (money.startsWith('-')) {
      ctx.addIssue({ code: 'custom', message: 'must be zero or more' });
      return z.NEVER;
    }
    return money;
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be an ETB amount' });
    return z.NEVER;
  }
});

const signedMoneyField = z
  .union([z.string(), z.number()])
  .transform((value, ctx) => {
    try {
      return toMoney(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be an ETB amount' });
      return z.NEVER;
    }
  });

const dimensionField = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const raw = typeof value === 'number' ? String(value) : value.trim();
    if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
      ctx.addIssue({ code: 'custom', message: 'must be a number' });
      return z.NEVER;
    }
    return raw;
  });

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const ProductImageBody = z.object({
  mediaId: z.uuid(),
  alt: z.string().trim().max(160).optional(),
});

export const ProductVariantBody = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().max(80).optional(),
  extraEtb: signedMoneyField.optional(),
  stockQty: z.number().int().min(0).optional(),
  active: z.boolean().optional(),
});

export const CreateProductBody = z.object({
  name: z.string().trim().min(1).max(200),
  slug: optionalText(180),
  sku: optionalText(80),
  barcode: optionalText(64),
  brandId: z.uuid().nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  status: z.enum(['active', 'draft', 'hidden', 'archived']).optional(),
  condition: z.enum(['New', 'Refurbished', 'Used']).optional(),
  featured: z.boolean().optional(),
  badge: optionalText(24),
  shortDescription: optionalText(160),
  description: optionalText(8000),
  priceEtb: moneyField.optional(),
  compareEtb: moneyField.optional(),
  costEtb: z.union([moneyField, z.null()]).optional(),
  stockQty: z.number().int().min(0).optional(),
  lowStockAt: z.number().int().min(0).optional(),
  allowBackorder: z.boolean().optional(),
  prepayOnly: z.boolean().optional(),
  showViewers: z.boolean().optional(),
  refundable: z.boolean().optional(),
  warrantyMonths: z.number().int().min(0).optional(),
  weightKg: dimensionField,
  lengthCm: dimensionField,
  widthCm: dimensionField,
  heightCm: dimensionField,
  images: z.array(ProductImageBody).max(8).optional(),
  values: z.record(z.uuid(), z.string().trim().max(200)).optional(),
  extraSpecs: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        value: z.string().trim().min(1).max(200),
      }),
    )
    .max(40)
    .optional(),
  accessories: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
  variants: z.array(ProductVariantBody).max(40).optional(),
});
export type CreateProductBody = z.output<typeof CreateProductBody>;

export const PatchProductBody = CreateProductBody.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);
export type PatchProductBody = z.output<typeof PatchProductBody>;

export const BulkProductsBody = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('status'),
    ids: z.array(z.uuid()).min(1).max(200),
    status: z.enum(['active', 'draft', 'hidden', 'archived']),
  }),
  z.object({
    action: z.literal('delete'),
    ids: z.array(z.uuid()).min(1).max(200),
  }),
]);
export type BulkProductsBody = z.output<typeof BulkProductsBody>;

export type ProductImageBody = z.output<typeof ProductImageBody>;
export type ProductVariantBody = z.output<typeof ProductVariantBody>;
