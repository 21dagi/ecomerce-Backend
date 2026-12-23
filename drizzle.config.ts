import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// drizzle-kit runs outside Nest, so read `.env` here. Shell variables still win.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const url = process.env.DATABASE_URL;

// `generate` only diffs the schema and needs no database. `migrate` and `studio` do.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  verbose: true,
  ...(url ? { dbCredentials: { url } } : {}),
});
