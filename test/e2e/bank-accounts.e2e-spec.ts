import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLogs } from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const CBE = {
  bankCode: 'cbe',
  bankName: 'Commercial Bank of Ethiopia',
  accountName: 'Gibe Market PLC',
  accountNumber: '1000 1234-56789',
};

describe('Bank accounts for manual payment (e2e)', () => {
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

  const send = (
    method: 'post' | 'put' | 'delete',
    path: string,
    cookie: string,
    body: object = {},
  ) =>
    ctx.http[method](path)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);

  async function staff(role: 'SUPER_ADMIN' | 'FINANCE' | 'DISPATCH') {
    const login = {
      email: `${role.toLowerCase()}@gibe.et`,
      password: 'staff-password-1234',
    };
    await createStaffUser(ctx.db, ctx.env, { ...login, role });
    const res = await send('post', '/admin/auth/login', '', login).expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  async function customer() {
    const res = await send('post', '/auth/register', '', {
      fullName: 'Hana Tesfaye',
      email: `buyer.${randomUUID()}@gibe.et`,
      password: 'super-secure-password',
    }).expect(201);
    return firstCookiePair(res.headers['set-cookie']);
  }

  it('shows customers the active accounts only', async () => {
    const [admin, buyer] = [await staff('SUPER_ADMIN'), await customer()];
    const created = await send('post', '/admin/bank-accounts', admin, {
      ...CBE,
      sortOrder: 2,
    }).expect(201);
    const { account } = created.body;
    expect(account.accountNumber).toBe('1000123456789');
    await send('post', '/admin/bank-accounts', admin, {
      ...CBE,
      accountNumber: '1000999999999',
      sortOrder: 1,
    }).expect(201);
    const seen = async () =>
      (
        await ctx.http.get('/me/bank-accounts').set('Cookie', buyer).expect(200)
      ).body.items.map((item: { accountNumber: string }) => item.accountNumber);
    expect(await seen()).toEqual(['1000999999999', '1000123456789']);
    const { body } = await ctx.http
      .get('/me/bank-accounts')
      .set('Cookie', buyer);
    expect(body.items[0].reference.example).toBe('FT25211G11JQ');

    await send('put', `/admin/bank-accounts/${account.id}`, admin, {
      ...CBE,
      active: false,
    }).expect(200);
    expect(await seen()).toEqual(['1000999999999']);
    await ctx.http.get('/me/bank-accounts').expect(401);
  });

  it('refuses the same account twice, and numbers with letters', async () => {
    const admin = await staff('SUPER_ADMIN');
    const add = (extra: object) =>
      send('post', '/admin/bank-accounts', admin, { ...CBE, ...extra });
    await add({}).expect(201);
    await add({ accountNumber: '1000123456789' }).expect(409);
    await add({ accountNumber: '10001234O6789' }).expect(400);
    await add({ bankCode: 'awash', bankName: 'Awash Bank' }).expect(201);
  });

  it('lets only the store admin change them, and records every change', async () => {
    const [admin, finance, dispatch] = [
      await staff('SUPER_ADMIN'),
      await staff('FINANCE'),
      await staff('DISPATCH'),
    ];
    const path = '/admin/bank-accounts';
    await send('post', path, finance, CBE).expect(403);
    const { id } = (await send('post', path, admin, CBE).expect(201)).body
      .account;
    await ctx.http.get(path).set('Cookie', finance).expect(200);
    await ctx.http.get(path).set('Cookie', dispatch).expect(403);
    await send('put', `${path}/${id}`, finance, CBE).expect(403);
    await send('delete', `${path}/${id}`, finance).expect(403);

    await send('put', `${path}/${id}`, admin, {
      ...CBE,
      accountNumber: '5555555555',
    }).expect(200);
    await send('delete', `${path}/${id}`, admin).expect(204);
    await send('delete', `${path}/${id}`, admin).expect(404);
    const log = await ctx.db.select().from(auditLogs);
    const changes = log.filter((row) => row.entity === 'bank_account');
    expect(changes.map((row) => row.action).sort()).toEqual([
      'bank_account.create',
      'bank_account.delete',
      'bank_account.update',
    ]);
    expect(
      changes.find((row) => row.action === 'bank_account.update'),
    ).toMatchObject({
      before: { accountNumber: '1000123456789' },
      after: { accountNumber: '5555555555' },
    });
  });
});
