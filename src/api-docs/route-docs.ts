import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The OpenAPI 3.0 schema words that `tools/api-docs/generate.ts` writes. */
export interface RouteSchema {
  type?: 'string' | 'number' | 'boolean' | 'array' | 'object';
  format?: string;
  nullable?: boolean;
  enum?: (string | number | boolean)[];
  items?: RouteSchema;
  properties?: Record<string, RouteSchema>;
  required?: string[];
  additionalProperties?: RouteSchema;
  anyOf?: RouteSchema[];
}

export interface RouteDoc {
  summary: string;
  description?: string;
  /** Only when it is not JSON. */
  contentType?: string;
  /** What the input fields mean, as `buyNow.quantity`. */
  fields?: Record<string, string>;
  /** Left out when the answer has no body. */
  response?: RouteSchema;
}

/** By `Controller.method`. Generated from the code: `pnpm docs:generate`. */
export function loadRouteDocs(): Record<string, RouteDoc> {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, 'routes.json'), 'utf8'),
  ) as Record<string, RouteDoc>;
}
