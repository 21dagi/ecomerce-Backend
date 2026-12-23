import { pgTableCreator } from 'drizzle-orm/pg-core';

/**
 * Table factory for every Gibe table. TypeScript keys are camelCase and
 * columns come out snake_case (`fullName` → `full_name`). drizzle-kit reads
 * the casing from the table itself, so there is no second setting to keep
 * in sync.
 */
export const table = pgTableCreator((name) => name, 'snake_case');
