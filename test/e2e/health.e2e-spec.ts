import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestAppContext } from './create-test-app.js';

describe('Health (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('GET /health/live returns 200 without touching dependencies', async () => {
    const res = await ctx.http.get('/health/live').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /health/ready reports postgres, redis, and minio as up', async () => {
    const res = await ctx.http.get('/health/ready').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.details).toMatchObject({
      postgres: { status: 'up' },
      redis: { status: 'up' },
      minio: { status: 'up' },
    });
  });
});
