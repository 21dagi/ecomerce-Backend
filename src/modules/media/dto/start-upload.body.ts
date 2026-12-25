import { z } from 'zod';

export const StartUploadBody = z
  .object({
    kind: z.enum(['brand', 'category', 'product', 'ad']),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    byteSize: z.number().int().positive().max(5_000_000),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'ad' && value.mimeType === 'image/jpeg') {
      ctx.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message: 'Ad images must be PNG or WebP so transparency is kept',
      });
    }
  });
export type StartUploadBody = z.output<typeof StartUploadBody>;
