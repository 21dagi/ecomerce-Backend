import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../../src/common/crypto/tokens.js';
import { SESSION_COOKIE_NAMES } from '../../src/common/http/cookies.js';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import {
  customerOauthAccounts,
  customers,
  sessions,
} from '../../src/database/schema/index.js';
import type { GoogleIdentity } from '../../src/modules/auth/google-id-token.verifier.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { extractCookies, firstCookiePair } from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Customer Auth (e2e)', () => {
  const verifyCodeMock = vi.fn<(code: string) => Promise<GoogleIdentity>>();
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      googleVerifier: { verifyCode: verifyCodeMock },
    });
  });

  beforeEach(async () => {
    await ctx.resetState();
    verifyCodeMock.mockReset();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('registers a customer, sets HttpOnly SameSite=Lax cookie, hashes token in DB, and serves /auth/me', async () => {
    const res = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Selamawit Tadesse',
        email: 'Selam@Gibe.ET',
        password: 'super-secure-password',
      })
      .expect(201);

    expect(res.body.customer).toMatchObject({
      fullName: 'Selamawit Tadesse',
      email: 'selam@gibe.et',
      phone: null,
      avatarUrl: null,
    });
    expect(res.body.customer.passwordHash).toBeUndefined();

    const cookies = extractCookies(res.headers['set-cookie']);
    const sessionCookie = cookies[SESSION_COOKIE_NAMES.customer];
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie!.attributes).toContain('HttpOnly');
    expect(sessionCookie!.attributes).toContain('SameSite=Lax');

    const cookiePair = sessionCookie!.raw.split(';')[0]!;
    const cookieVal = decodeURIComponent(
      cookiePair.slice(cookiePair.indexOf('=') + 1),
    );
    const rawToken = cookieVal.split('.')[0]!;

    // DB stores sha256(rawToken), never the raw token itself.
    const dbSessions = await ctx.db.select().from(sessions);
    expect(dbSessions).toHaveLength(1);
    expect(dbSessions[0]!.tokenHash).toBe(sha256Hex(rawToken));
    expect(dbSessions[0]!.tokenHash).not.toBe(rawToken);

    // /auth/me returns the profile.
    const meRes = await ctx.http
      .get('/auth/me')
      .set('Cookie', cookiePair)
      .expect(200);
    expect(meRes.body.customer.email).toBe('selam@gibe.et');
  });

  it('returns identical 401 bodies for unknown email and wrong password, and rate-limits the 6th attempt', async () => {
    await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Dawit',
        email: 'dawit@gibe.et',
        password: 'correct-password-123',
      })
      .expect(201);

    const unknownRes = await ctx.http
      .post('/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'nobody@gibe.et', password: 'wrong-password-123' })
      .expect(401);

    const wrongPwRes = await ctx.http
      .post('/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'dawit@gibe.et', password: 'wrong-password-123' })
      .expect(401);

    expect(unknownRes.body.error).toEqual(wrongPwRes.body.error);
    expect(unknownRes.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);

    // Route throttle is 5/min/IP: we already made 2 login calls above; 3 more succeed in reaching 401, 6th hits 429.
    for (let i = 0; i < 3; i++) {
      await ctx.http
        .post('/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'dawit@gibe.et', password: 'wrong-password-123' })
        .expect(401);
    }
    const throttled = await ctx.http
      .post('/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'dawit@gibe.et', password: 'wrong-password-123' })
      .expect(429);
    expect(throttled.body.error.code).toBe(ErrorCode.RATE_LIMITED);
  });

  it('falls back to Postgres when Redis is flushed mid-session, and clears both on logout', async () => {
    const reg = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Hanna',
        email: 'hanna@gibe.et',
        password: 'hanna-password-123',
      })
      .expect(201);

    const cookiePair = firstCookiePair(reg.headers['set-cookie']);

    // Flush Redis mid-session; Postgres fallback must keep the user signed in.
    await ctx.redis.flushdb();
    await ctx.http.get('/auth/me').set('Cookie', cookiePair).expect(200);

    // Logout clears cookie, Redis key, and DB session row.
    const logoutRes = await ctx.http
      .post('/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookiePair)
      .expect(204);

    const cleared = extractCookies(logoutRes.headers['set-cookie'])[
      SESSION_COOKIE_NAMES.customer
    ];
    expect(cleared?.attributes).toContain('Max-Age=0');

    const remaining = await ctx.db.select().from(sessions);
    expect(remaining).toHaveLength(0);

    await ctx.http.get('/auth/me').set('Cookie', cookiePair).expect(401);
  });

  it('handles Google sign-in: new user, link by sub, link by verified email, and never links unverified email', async () => {
    // 1. New user via Google
    verifyCodeMock.mockResolvedValueOnce({
      sub: 'google-sub-1',
      email: 'guser@gibe.et',
      emailVerified: true,
      name: 'Google User',
      givenName: 'Google',
      familyName: 'User',
      picture: 'https://example.com/a.png',
      locale: 'en',
      hostedDomain: null,
      claims: { sub: 'google-sub-1', email: 'guser@gibe.et', email_verified: true },
    });

    const first = await ctx.http
      .post('/auth/google')
      .set('Origin', ORIGIN)
      .send({ code: 'auth-code-1' })
      .expect(200);
    expect(first.body.customer.email).toBe('guser@gibe.et');
    const firstId = first.body.customer.id as string;

    // 2. Subsequent login by same sub reuses the same customer
    verifyCodeMock.mockResolvedValueOnce({
      sub: 'google-sub-1',
      email: 'guser@gibe.et',
      emailVerified: true,
      name: 'Google User Updated',
      givenName: 'Google',
      familyName: 'User',
      picture: null,
      locale: 'en',
      hostedDomain: null,
      claims: { sub: 'google-sub-1', email: 'guser@gibe.et', email_verified: true },
    });

    const second = await ctx.http
      .post('/auth/google')
      .set('Origin', ORIGIN)
      .send({ code: 'auth-code-2' })
      .expect(200);
    expect(second.body.customer.id).toBe(firstId);

    // 3. Existing password user with verified Google email links to that customer
    const reg = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Existing Verified',
        email: 'existing@gibe.et',
        password: 'password-123456',
      })
      .expect(201);
    const existingId = reg.body.customer.id as string;

    verifyCodeMock.mockResolvedValueOnce({
      sub: 'google-sub-2',
      email: 'existing@gibe.et',
      emailVerified: true,
      name: 'Existing Verified',
      givenName: null,
      familyName: null,
      picture: null,
      locale: null,
      hostedDomain: null,
      claims: { sub: 'google-sub-2', email: 'existing@gibe.et', email_verified: true },
    });

    const linked = await ctx.http
      .post('/auth/google')
      .set('Origin', ORIGIN)
      .send({ code: 'auth-code-3' })
      .expect(200);
    expect(linked.body.customer.id).toBe(existingId);

    // 4. Unverified email MUST NOT link to an existing customer with that email
    const reg2 = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Victim Account',
        email: 'victim@gibe.et',
        password: 'password-123456',
      })
      .expect(201);
    const victimId = reg2.body.customer.id as string;

    verifyCodeMock.mockResolvedValueOnce({
      sub: 'google-sub-attacker',
      email: 'victim@gibe.et',
      emailVerified: false,
      name: 'Attacker',
      givenName: null,
      familyName: null,
      picture: null,
      locale: null,
      hostedDomain: null,
      claims: { sub: 'google-sub-attacker', email: 'victim@gibe.et', email_verified: false },
    });

    const unverifiedRes = await ctx.http
      .post('/auth/google')
      .set('Origin', ORIGIN)
      .send({ code: 'auth-code-4' })
      .expect(200);
    expect(unverifiedRes.body.customer.id).not.toBe(victimId);
    expect(unverifiedRes.body.customer.email).toBeNull();

    const victimLinks = await ctx.db
      .select()
      .from(customerOauthAccounts)
      .where(eq(customerOauthAccounts.customerId, victimId));
    expect(victimLinks).toHaveLength(0);

    const allCustomers = await ctx.db.select().from(customers);
    expect(allCustomers).toHaveLength(4);
  });
});
