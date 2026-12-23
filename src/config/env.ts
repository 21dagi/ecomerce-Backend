import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { envSchema, type Env } from './env.schema.js';

/** Injection token for the validated environment (`@Inject(ENV) env: Env`). */
export const ENV = Symbol('ENV');

export class EnvValidationError extends Error {
  constructor(details: string) {
    super(`Invalid environment configuration:\n${details}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Loads `.env` from the working directory when the file exists. Variables that
 * are already set in the process environment take precedence over the file.
 */
export function loadDotEnvFile(path = resolve(process.cwd(), '.env')): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}

/**
 * Validates `source` against `schema`. Empty values (`KEY=`) count as unset,
 * so optional variables can be left blank in `.env`.
 */
export function parseEnv<TSchema extends z.ZodType>(
  schema: TSchema,
  source: NodeJS.ProcessEnv = process.env,
): z.output<TSchema> {
  const input = Object.fromEntries(
    Object.entries(source).filter(
      ([, value]) => value !== undefined && value !== '',
    ),
  );
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new EnvValidationError(z.prettifyError(result.error));
  }
  return result.data;
}

let cachedEnv: Env | undefined;

/** Loads `.env`, validates the full schema once, and caches the result. */
export function loadEnv(): Env {
  if (!cachedEnv) {
    loadDotEnvFile();
    cachedEnv = parseEnv(envSchema);
  }
  return cachedEnv;
}
