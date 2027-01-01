import type { INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type {
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  ResponsesObject,
  SchemaObject,
} from '@nestjs/swagger';
import { SESSION_COOKIE_NAMES } from '../common/http/cookies.js';
import { ACCESS_POLICY } from '../modules/identity/access/access.decorators.js';
import type { AccessPolicy } from '../modules/identity/access/access.types.js';
import {
  PARAMETER_EXAMPLES,
  PARAMETER_HINTS,
  requestExamples,
  ROUTE_HEADERS,
} from './examples.js';
import { introduction } from './intro.js';
import {
  loadRouteDocs,
  type RouteDoc,
  type RouteSchema,
} from './route-docs.js';
import { type DocPage, DOC_SECTIONS, sectionOf } from './sections.js';
import { exampleInput, withExamples } from './values.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const CUSTOMER = 'customer-session';
const STAFF = 'staff-session';
/** Where `@Throttle({ default })` keeps its limit. */
const THROTTLE = {
  limit: 'THROTTLER:LIMITdefault',
  ttl: 'THROTTLER:TTLdefault',
};

interface RouteFacts {
  policy?: AccessPolicy;
  limit?: number;
  ttl?: number;
}

/**
 * The whole API as one OpenAPI document. Nest finds the routes and their
 * inputs, `routes.json` says what they do and answer, and the access
 * decorators say who may call them.
 */
export function buildApiDocument(
  app: INestApplication,
  password?: string,
): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Gibe-market API')
    .setDescription(introduction('all', password))
    .setVersion('1.0')
    .addCookieAuth(SESSION_COOKIE_NAMES.customer, cookie('customer'), CUSTOMER)
    .addCookieAuth(SESSION_COOKIE_NAMES.staff, cookie('staff'), STAFF)
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (controller, method) => `${controller}.${method}`,
  });

  const docs = loadRouteDocs();
  const facts = routeFacts(app);
  const examples = requestExamples(password);
  for (const { method: verb, operation } of operations(document)) {
    const key = operation.operationId!;
    const doc = docs[key];
    if (!doc) throw new Error(`Run \`pnpm docs:generate\`: ${key} is missing.`);
    const [controller, method] = key.split('.') as [string, string];
    describe(operation, key, doc, facts.get(key) ?? {}, examples[key], verb);
    operation.operationId = `${controller.replace('Controller', '')}_${method}`;
    operation.tags = [sectionOf(controller, method).name];
  }
  document.tags = DOC_SECTIONS.map(({ name, description }) => ({
    name,
    description,
  }));
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, Error: ERROR_SCHEMA },
  };
  return document;
}

/** The part of the document that belongs on one page. */
export function documentPage(
  document: OpenAPIObject,
  page: DocPage,
  title: string,
  password?: string,
): OpenAPIObject {
  const names = new Set(
    DOC_SECTIONS.filter(({ pages }) => pages.includes(page)).map(
      ({ name }) => name,
    ),
  );
  const paths: OpenAPIObject['paths'] = {};
  for (const [path, item] of Object.entries(document.paths)) {
    const kept = Object.entries(item).filter(([, operation]) =>
      (operation as OperationObject).tags?.some((tag) => names.has(tag)),
    );
    if (kept.length > 0) paths[path] = Object.fromEntries(kept);
  }
  return {
    ...document,
    info: {
      ...document.info,
      title: `Gibe-market API: ${title}`,
      description: introduction(page, password),
    },
    tags: document.tags!.filter(({ name }) => names.has(name)),
    paths,
  };
}

export function* operations(
  document: OpenAPIObject,
): Generator<{ path: string; method: string; operation: OperationObject }> {
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of METHODS) {
      const operation = item[method];
      if (operation) yield { path, method, operation };
    }
  }
}

function describe(
  operation: OperationObject,
  key: string,
  doc: RouteDoc,
  { policy, limit, ttl }: RouteFacts,
  examples: Record<string, unknown> | undefined,
  verb: string,
): void {
  operation.summary = doc.summary;
  operation.description = [
    doc.description,
    `**Who:** ${who(policy)}`,
    limit && ttl ? `**Limit:** ${limit} in ${duration(ttl)}` : undefined,
  ]
    .filter(Boolean)
    .join('\n\n');
  if (policy?.kind === 'customer') operation.security = [{ [CUSTOMER]: [] }];
  if (policy?.kind === 'staff') operation.security = [{ [STAFF]: [] }];

  const parameters = (operation.parameters ?? []) as ParameterObject[];
  for (const parameter of parameters) {
    parameter.schema = plainSchema(parameter.schema as SchemaObject);
    parameter.description ??=
      doc.fields?.[parameter.name] ??
      (parameter.in === 'query' ? undefined : PARAMETER_HINTS[parameter.name]);
    const example = PARAMETER_EXAMPLES[`${key}.${parameter.name}`];
    if (example) parameter.example = example;
  }
  const header = ROUTE_HEADERS[key];
  if (header) {
    parameters.push({ in: 'header', schema: { type: 'string' }, ...header });
    operation.parameters = parameters;
  }

  const body = jsonBody(operation);
  if (body) {
    body.schema = plainSchema(body.schema as SchemaObject);
    describeFields(body.schema as SchemaObject, doc.fields ?? {});
    const shown = examples ?? {
      Example: exampleInput(body.schema as SchemaObject),
    };
    body.examples = Object.fromEntries(
      Object.entries(shown).map(([title, value]) => [
        title,
        { summary: title, value },
      ]),
    );
  }
  operation.responses = responses(operation, doc, policy, {
    input: Boolean(body) || parameters.length > 0,
    write: verb !== 'get',
  });
}

function who(policy: AccessPolicy | undefined): string {
  if (policy?.kind === 'customer') return 'a signed-in customer';
  if (policy?.kind !== 'staff') return 'everyone';
  const { permissions } = policy;
  return permissions.length === 0
    ? 'any signed-in staff member'
    : `staff with ${permissions.map((code) => `\`${code}\``).join(' and ')}`;
}

function duration(ms: number): string {
  const minutes = ms / 60_000;
  return minutes === 1 ? 'a minute' : `${minutes} minutes`;
}

export function jsonBody(operation: OperationObject) {
  const body = operation.requestBody;
  return body && 'content' in body
    ? body.content['application/json']
    : undefined;
}

/** Shorter and easier to read, with the same meaning. */
function plainSchema(schema: SchemaObject | undefined): SchemaObject {
  if (!schema || typeof schema !== 'object') return {};
  const { pattern, anyOf, ...rest } = schema;
  const plain: SchemaObject = { ...rest };
  // The format says it already, and the pattern is 200 characters.
  if (pattern && !schema.format) plain.pattern = pattern;
  if (anyOf) {
    const parts = anyOf.map((part) => plainSchema(part as SchemaObject));
    const flag = parts.find((part) => part.type === 'boolean');
    const text = parts.find((part) => part.type === 'string');
    const number = parts.some((part) => part.type === 'number');
    if (flag && text?.enum) return { ...plain, type: 'boolean' };
    // Amounts are accepted as text and as a number.
    if (text && number && parts.length === 2) return { ...plain, ...text };
    plain.anyOf = parts;
  }
  for (const list of ['oneOf', 'allOf'] as const) {
    if (schema[list]) {
      plain[list] = schema[list].map((part) =>
        plainSchema(part as SchemaObject),
      );
    }
  }
  if (schema.items) plain.items = plainSchema(schema.items as SchemaObject);
  if (schema.properties) {
    plain.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, value]) => [
        name,
        plainSchema(value as SchemaObject),
      ]),
    );
  }
  return plain;
}

function describeFields(
  schema: SchemaObject,
  fields: Record<string, string>,
  prefix = '',
): void {
  for (const part of [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])]) {
    describeFields(part as SchemaObject, fields, prefix);
  }
  for (const [name, value] of Object.entries(schema.properties ?? {})) {
    const field = value as SchemaObject;
    const text = fields[prefix + name];
    if (text) field.description ??= text;
    describeFields(field, fields, `${prefix}${name}.`);
  }
}

const ERROR_SCHEMA: SchemaObject = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', example: 'NOT_FOUND' },
        message: { type: 'string', example: 'That order was not found.' },
        details: { description: 'Depends on the code.' },
      },
    },
    requestId: {
      type: 'string',
      description: 'Finds this request in the logs.',
    },
  },
};

const SUCCESS: Record<string, string> = {
  200: 'Done',
  201: 'Saved',
  204: 'Done. No body',
};

function responses(
  operation: OperationObject,
  doc: RouteDoc,
  policy: AccessPolicy | undefined,
  { input, write }: { input: boolean; write: boolean },
): ResponsesObject {
  const result: ResponsesObject = {};
  for (const [status, found] of Object.entries(operation.responses ?? {})) {
    const success = status.startsWith('2');
    if (success && doc.response && status !== '204') {
      result[status] = {
        description: SUCCESS[status] ?? 'Done',
        content: {
          [contentType(doc)]: { schema: withExamples(doc.response) },
        },
      };
    } else {
      // The health check describes its own 503.
      result[status] = success
        ? { description: SUCCESS[status] ?? 'Done' }
        : found!;
    }
  }
  const error = (status: number, description: string, example: unknown) => {
    result[status] ??= {
      description,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/Error' },
          example,
        },
      },
    };
  };
  const body = (code: string, message: string, details?: unknown) => ({
    error: { code, message, ...(details ? { details } : {}) },
    requestId: 'a1b2c3',
  });
  if (input) {
    error(
      400,
      'An input is missing or wrong',
      body('VALIDATION_FAILED', 'Some fields are not valid.', [
        { path: 'field', message: 'Required' },
      ]),
    );
  }
  if (policy && policy.kind !== 'public') {
    error(401, 'Not signed in', body('AUTH_REQUIRED', 'Sign in to continue.'));
  }
  if (policy?.kind === 'staff' && policy.permissions.length > 0) {
    error(
      403,
      'The role does not allow it',
      body('FORBIDDEN', 'You do not have permission to do this.'),
    );
  }
  const hasPath = (operation.parameters as ParameterObject[] | undefined)?.some(
    (parameter) => parameter.in === 'path',
  );
  if (hasPath) error(404, 'Not found', body('NOT_FOUND', 'Not found.'));
  if (write && policy && policy.kind !== 'public') {
    error(
      409,
      'Not possible right now. `error.code` says why',
      body('CONFLICT', 'It was changed in the meantime.'),
    );
  }
  error(
    429,
    'Too many requests. Try again after `Retry-After` seconds',
    body('RATE_LIMITED', 'Too many requests.'),
  );
  return result;
}

function contentType({ contentType: explicit, response }: RouteDoc): string {
  return (
    explicit ??
    ((response as RouteSchema | undefined)?.format === 'binary'
      ? 'application/octet-stream'
      : 'application/json')
  );
}

function routeFacts(app: INestApplication): Map<string, RouteFacts> {
  const facts = new Map<string, RouteFacts>();
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (typeof metatype !== 'function') continue;
      const handlers = metatype.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(handlers)) {
        const handler = handlers[name];
        if (typeof handler !== 'function') continue;
        const read = (key: string): unknown =>
          Reflect.getMetadata(key, handler) ??
          Reflect.getMetadata(key, metatype);
        facts.set(`${metatype.name}.${name}`, {
          policy: read(ACCESS_POLICY) as AccessPolicy,
          limit: read(THROTTLE.limit) as number,
          ttl: read(THROTTLE.ttl) as number,
        });
      }
    }
  }
  return facts;
}

function cookie(kind: 'customer' | 'staff') {
  return {
    type: 'apiKey' as const,
    in: 'cookie',
    description: `Nothing to fill in here. Use "Sign in: ${kind}" and your browser sends the cookie by itself.`,
  };
}
