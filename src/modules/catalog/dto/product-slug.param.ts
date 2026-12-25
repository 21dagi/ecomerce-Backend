import { z } from 'zod';

export const ProductSlugParam = z.string().trim().min(1).max(180);
export type ProductSlugParam = z.output<typeof ProductSlugParam>;
