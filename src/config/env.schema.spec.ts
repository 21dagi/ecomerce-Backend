import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

const validBase = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://gibe:gibe@localhost:5432/gibe_test',
  REDIS_URL: 'redis://localhost:6379/1',
  MINIO_ENDPOINT: 'http://localhost:9000',
  MINIO_ACCESS_KEY: 'gibe',
  MINIO_SECRET_KEY: 'gibe-minio-secret',
  MINIO_PUBLIC_BASE_URL: 'http://localhost:9000/gibe-public',
  SESSION_SECRET: '0123456789abcdef0123456789abcdef',
  STOREFRONT_ORIGIN: 'http://localhost:3001',
  ADMIN_ORIGIN: 'http://localhost:3001',
};

describe('envSchema', () => {
  it('parses valid environment and computes derived fields', () => {
    const parsed = envSchema.parse(validBase);
    expect(parsed.COOKIE_SECURE).toBe(false);
    expect(parsed.SWAGGER_ENABLED).toBe(true);
    expect(parsed.SESSION_SECRETS).toEqual([validBase.SESSION_SECRET]);
    expect(parsed.ALLOWED_ORIGINS).toEqual(['http://localhost:3001']);
  });

  it('rejects missing or short SESSION_SECRET', () => {
    const { SESSION_SECRET: _, ...withoutSecret } = validBase;
    expect(envSchema.safeParse(withoutSecret).success).toBe(false);
    expect(
      envSchema.safeParse({ ...validBase, SESSION_SECRET: 'too-short' })
        .success,
    ).toBe(false);
  });

  it('rejects partial Google credentials or identical rotation secret', () => {
    expect(
      envSchema.safeParse({ ...validBase, GOOGLE_CLIENT_ID: 'only-id' })
        .success,
    ).toBe(false);
    expect(
      envSchema.safeParse({
        ...validBase,
        SESSION_SECRET_PREVIOUS: validBase.SESSION_SECRET,
      }).success,
    ).toBe(false);
  });

  it('uses one address for driver links and lets it answer', () => {
    expect(envSchema.parse(validBase).DRIVER_LINK_URL).toBe(
      'http://localhost:3001',
    );
    const set = envSchema.parse({
      ...validBase,
      DRIVER_LINK_URL: 'https://go.gibe.et/',
    });
    expect(set.DRIVER_LINK_URL).toBe('https://go.gibe.et');
    expect(set.ALLOWED_ORIGINS).toContain('https://go.gibe.et');
    expect(
      envSchema.safeParse({ ...validBase, DRIVER_LINK_URL: 'gibe.et' }).success,
    ).toBe(false);

    // Real texts must not carry a link that opens only on this computer.
    const live = { ...validBase, SMS_MODE: 'live', SMS_API_KEY: 'key' };
    expect(envSchema.safeParse(live).success).toBe(false);
    expect(
      envSchema.safeParse({ ...live, DRIVER_LINK_URL: 'https://gibe.et' })
        .success,
    ).toBe(true);
  });

  it('enforces HTTPS origins and secure cookies in production', () => {
    expect(
      envSchema.safeParse({
        ...validBase,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
        STOREFRONT_ORIGIN: 'https://gibe.et',
        ADMIN_ORIGIN: 'https://admin.gibe.et',
      }).success,
    ).toBe(false);

    expect(
      envSchema.safeParse({
        ...validBase,
        NODE_ENV: 'production',
      }).success,
    ).toBe(false);

    const production = {
      NODE_ENV: 'production',
      STOREFRONT_ORIGIN: 'https://gibe.et',
      ADMIN_ORIGIN: 'https://admin.gibe.et',
      CHAPA_SECRET_KEY: 'CHASECK_TEST-production-alias-key',
      CHAPA_WEBHOOK_SECRET: 'production-webhook-secret',
    };
    const prod = envSchema.parse({ ...validBase, ...production });
    expect(prod.COOKIE_SECURE).toBe(true);
    expect(prod.SWAGGER_ENABLED).toBe(false);
    expect(prod.CHAPA_SECRET).toBe('CHASECK_TEST-production-alias-key');
    expect(prod.CHAPA_LOCAL).toBe(false);

    const docs = { ...validBase, ...production };
    expect(
      envSchema.parse({ ...docs, SWAGGER_PASSWORD: 'a-long-password' }),
    ).toMatchObject({ SWAGGER_ENABLED: true });
    expect(
      envSchema.safeParse({ ...docs, SWAGGER_ENABLED: 'true' }).success,
    ).toBe(false);
  });
});
