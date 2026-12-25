import { z } from 'zod';

export const UuidParam = z.uuid();
export type UuidParam = z.output<typeof UuidParam>;
