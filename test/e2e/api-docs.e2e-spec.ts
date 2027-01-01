import { ModulesContainer } from '@nestjs/core';
import type { OpenAPIObject, ParameterObject } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { jsonBody, operations } from '../../src/api-docs/document.js';
import { DOC_PAGES, DOC_SECTIONS } from '../../src/api-docs/sections.js';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { staffUsers } from '../../src/database/schema/index.js';
import {
  REVIEWER_CUSTOMER,
  REVIEWER_STAFF,
} from '../../src/database/seed/reviewers.data.js';
import { syncReviewers } from '../../src/database/seed/reviewers.seed.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { firstCookiePair, seedAccessControl } from './factories.js';

const PASSWORD = 'docs-password-123';
const HOST = 'api.example.com';

describe('API documentation (e2e)', () => {
  let ctx: TestAppContext;
  let all: OpenAPIObject;

  const read = (path: string) =>
    ctx.http.get(path).set('Host', HOST).auth('reviewer', PASSWORD);

  beforeAll(async () => {
    ctx = await createTestApp({ docsPassword: PASSWORD });
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await syncReviewers(ctx.db, ctx.redis, ctx.env);
    all = (await read('/docs/all.json').expect(200)).body as OpenAPIObject;
  });

  // Signing in is limited to a few times a minute.
  beforeEach(() => ctx.redis.flushdb());

  afterAll(async () => {
    await ctx.close();
  });

  it('asks for the password before every page and file', async () => {
    for (const path of [
      '/docs',
      '/docs/',
      '/DOCS',
      '/docs/all.json',
      '/docs//all.json',
      '/%64ocs/all.json',
      '/docs/admin.json',
      '/docs/swagger-ui-init.js',
      '/docs/swagger-ui-bundle.js',
    ]) {
      const response = await ctx.http.get(path);
      expect([401, 404], path).toContain(response.status);
      expect(response.text).not.toContain(PASSWORD);
    }
    await ctx.http.get('/docs').auth('reviewer', 'wrong').expect(401);
    const page = await read('/docs').expect(200);
    expect(page.text).toContain('swagger-ui');
  });

  it('describes every route: what it does, who may use it and what it answers', () => {
    const routes = [...operations(all)];
    expect(routes.length).toBeGreaterThan(200);
    for (const { path, method, operation } of routes) {
      const name = `${method} ${path}`;
      expect(operation.summary, name).toBeTruthy();
      expect(operation.description, name).toContain('**Who:**');
      expect(operation.tags, name).toHaveLength(1);
      const isAdmin = path.startsWith('/admin') && operation.security;
      if (isAdmin) {
        expect(operation.security, name).toEqual([{ 'staff-session': [] }]);
      }
    }
    const ids = routes.map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts every route on a page and leaves no section empty', async () => {
    const shown = new Set<string>();
    for (const { page } of DOC_PAGES) {
      const { body } = await read(`/docs/${page}.json`).expect(200);
      for (const { path, method } of operations(body as OpenAPIObject)) {
        shown.add(`${method} ${path}`);
      }
    }
    expect(shown.size).toBe([...operations(all)].length);
    const used = new Set(
      [...operations(all)].flatMap(({ operation }) => operation.tags),
    );
    expect(DOC_SECTIONS.filter(({ name }) => !used.has(name))).toEqual([]);
  });

  it('only shows example inputs that the routes accept', async () => {
    const schemas = bodySchemas(ctx);
    const wrong: string[] = [];
    let checked = 0;
    for (const { operation } of operations(all)) {
      const body = jsonBody(operation);
      if (!body) continue;
      const schema = schemas.get(operation.operationId!);
      for (const [title, example] of Object.entries(body.examples ?? {})) {
        checked += 1;
        const { value } = example as { value: unknown };
        const result = await schema?.safeParseAsync(value);
        if (!result?.success) {
          wrong.push(
            `${operation.operationId} "${title}": ${result?.error.message ?? 'no schema'}`,
          );
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(100);
  });

  it('fills in a new order key each time the page is opened', async () => {
    const key = async () => {
      const { body } = await read('/docs/shop.json').expect(200);
      const { parameters } = (body as OpenAPIObject).paths['/checkout']!.post!;
      return (parameters as ParameterObject[]).find(
        ({ name }) => name === 'Idempotency-Key',
      );
    };
    const [first, second] = [await key(), await key()];
    expect(first).toMatchObject({ in: 'header', required: true });
    expect(first!.example).not.toBe(second!.example);
  });

  it('explains path parameters', () => {
    const unclear = [...operations(all)].flatMap(({ path, operation }) =>
      ((operation.parameters ?? []) as ParameterObject[])
        .filter(
          ({ in: place, description }) => place === 'path' && !description,
        )
        .map(({ name }) => `${path} ${name}`),
    );
    expect(unclear).toEqual([]);
  });

  it('signs in from its own page with every example account', async () => {
    const login = (path: string, email: string, origin = `https://${HOST}`) =>
      ctx.http
        .post(path)
        .set('Host', HOST)
        .set('Origin', origin)
        .send({ email, password: PASSWORD });

    const customer = await login('/auth/login', REVIEWER_CUSTOMER.email);
    expect(customer.status).toBe(200);
    await ctx.http
      .get('/cart')
      .set('Cookie', firstCookiePair(customer.headers['set-cookie']))
      .expect(200);

    for (const { email, role } of REVIEWER_STAFF) {
      await ctx.redis.flushdb();
      const staff = await login('/admin/auth/login', email);
      expect(staff.status).toBe(200);
      expect(staff.body.staff.role).toBe(role);
    }

    const other = await login(
      '/auth/login',
      REVIEWER_CUSTOMER.email,
      'https://evil.example',
    );
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe(ErrorCode.ORIGIN_REJECTED);
  });

  it('switches the accounts off with the password, and on again', async () => {
    const [{ email }] = REVIEWER_STAFF as [(typeof REVIEWER_STAFF)[number]];
    const signIn = () =>
      ctx.http.post('/admin/auth/login').send({ email, password: PASSWORD });
    const cookie = firstCookiePair((await signIn()).headers['set-cookie']);
    await ctx.http.get('/admin/auth/me').set('Cookie', cookie).expect(200);

    const off = { ...ctx.env, SWAGGER_PASSWORD: undefined };
    expect(await syncReviewers(ctx.db, ctx.redis, off)).toBe(false);
    await ctx.http.get('/admin/auth/me').set('Cookie', cookie).expect(401);
    const refused = await signIn();
    expect([401, 403]).toContain(refused.status);
    await ctx.http
      .post('/auth/login')
      .send({ email: REVIEWER_CUSTOMER.email, password: PASSWORD })
      .expect(401);

    expect(await syncReviewers(ctx.db, ctx.redis, ctx.env)).toBe(true);
    const [row] = await ctx.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.email, email));
    expect(row?.isActive).toBe(true);
  });
});

/** The Zod schema of every `@Body({ schema })`, by operation id. */
function bodySchemas(ctx: TestAppContext): Map<string, z.ZodType> {
  const found = new Map<string, z.ZodType>();
  for (const module of ctx.app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (typeof metatype !== 'function') continue;
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const args = (Reflect.getMetadata(
          '__routeArguments__',
          metatype,
          name,
        ) ?? {}) as Record<string, { schema?: z.ZodType }>;
        for (const [key, { schema }] of Object.entries(args)) {
          // 3 is the body in Nest's list of parameter kinds.
          if (key.startsWith('3:') && schema) {
            found.set(
              `${metatype.name.replace('Controller', '')}_${name}`,
              schema,
            );
          }
        }
      }
    }
  }
  return found;
}
