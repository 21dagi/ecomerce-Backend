import { z } from 'zod';

export const CategorySlugParam = z.string().trim().min(1).max(180);
export type CategorySlugParam = z.output<typeof CategorySlugParam>;
