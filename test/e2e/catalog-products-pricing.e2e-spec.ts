import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { productPriceHistory } from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Catalog product pricing (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function staffCookie(
    role: 'SUPER_ADMIN' | 'FINANCE' | 'CATALOG' = 'SUPER_ADMIN',
  ): Promise<string> {
    const email =
      role === 'FINANCE'
        ? 'finance@gibe.et'
        : role === 'CATALOG'
          ? 'catalog@gibe.et'
          : 'admin@gibe.et';
    await createStaffUser(ctx.db, ctx.env, {
      email,
      password: 'admin-password-1234',
      role,
    });
    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password: 'admin-password-1234' })
      .expect(200);
    return firstCookiePair(loginRes.headers['set-cookie']);
  }

  async function createDraft(cookie: string, extra?: Record<string, unknown>) {
    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Latitude 5440',
        sku: 'LAT-5440',
        status: 'draft',
        priceEtb: '45000.00',
        compareEtb: '0.00',
        stockQty: 4,
        ...extra,
      })
      .expect(201);
    return created.body.product as {
      id: string;
      priceEtb: string;
      compareEtb: string;
      costEtb: string | null;
    };
  }

  it('updates selling, compare-at and cost, and writes price history', async () => {
    const cookie = await staffCookie();
    const product = await createDraft(cookie);

    const updated = await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        items: [
          {
            id: product.id,
            priceEtb: '39900.00',
            compareEtb: '45000.00',
            costEtb: '28000.00',
          },
        ],
      })
      .expect(200);
    expect(updated.body.items[0]).toMatchObject({
      id: product.id,
      priceEtb: '39900.00',
      compareEtb: '45000.00',
      costEtb: '28000.00',
    });

    const history = await ctx.db.select().from(productPriceHistory);
    expect(history.some((row) => row.productId === product.id && row.priceEtb === '39900.00')).toBe(
      true,
    );
  });

  it('rejects a compare-at price that is not above the selling price', async () => {
    const cookie = await staffCookie();
    const product = await createDraft(cookie);

    await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        items: [
          {
            id: product.id,
            priceEtb: '45000.00',
            compareEtb: '45000.00',
          },
        ],
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      });
  });

  it('rejects a variant whose final price would be 0', async () => {
    const cookie = await staffCookie();
    const product = await createDraft(cookie, {
      variants: [{ name: 'Base', sku: 'LAT-5440-BASE', extraEtb: '-100.00' }],
    });

    await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        items: [
          {
            id: product.id,
            priceEtb: '50.00',
            compareEtb: '0.00',
          },
        ],
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      });
  });

  it('lets catalog staff change prices and refuses finance', async () => {
    const admin = await staffCookie();
    const product = await createDraft(admin);

    const catalog = await staffCookie('CATALOG');
    await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .set('Cookie', catalog)
      .send({
        items: [
          {
            id: product.id,
            priceEtb: '44000.00',
            compareEtb: '0.00',
          },
        ],
      })
      .expect(200);

    const finance = await staffCookie('FINANCE');
    await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .set('Cookie', finance)
      .send({
        items: [
          {
            id: product.id,
            priceEtb: '43000.00',
            compareEtb: '0.00',
          },
        ],
      })
      .expect(403);
  });

  it('rejects unauthenticated price writes', async () => {
    await ctx.http
      .patch('/admin/products/prices')
      .set('Origin', ORIGIN)
      .send({ items: [] })
      .expect(401);
  });
});
