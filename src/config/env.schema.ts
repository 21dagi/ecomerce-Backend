import type { NodeTrustProxy } from '@nestjs/platform-node';
import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();
const port = z.coerce.number().int().min(1).max(65_535);
const secret = z.string().min(32, 'must be at least 32 characters');
const httpUrl = z.url({ protocol: /^https?$/ });
// S3 bucket naming rules: 3–63 chars, lowercase letters, digits, dots and hyphens.
const bucket = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
    'must be a valid S3 bucket name',
  );

/** An http(s) origin such as `http://localhost:3001`, normalized to `URL.origin`. */
const origin = httpUrl.transform((value, ctx) => {
  const url = new URL(value);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    ctx.addIssue({
      code: 'custom',
      message: 'must be an origin without a path, e.g. https://gibe.et',
    });
    return z.NEVER;
  }
  return url.origin;
});

/**
 * Proxies whose X-Forwarded-* headers are trusted: `true`, `false`, or a
 * comma-separated list of addresses, CIDRs or names (`loopback`, `uniquelocal`).
 */
const trustProxy = z
  .string()
  .trim()
  .default('false')
  .transform((value): NodeTrustProxy => {
    if (value === 'true') return true;
    if (value === 'false' || value === '') return false;
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  });

/** Variables the database layer needs. Also used alone by the migration runner. */
export const databaseEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: positiveInt.default(10),
  DB_STATEMENT_TIMEOUT_MS: positiveInt.default(5_000),
  DB_IDLE_TX_TIMEOUT_MS: positiveInt.default(5_000),
  DB_ACQUIRE_TIMEOUT_MS: positiveInt.default(10_000),
});

/** Argon2id cost. Shared by the API and the seed script so both hash alike. */
export const passwordHashEnvSchema = z.object({
  // OWASP Argon2id baseline is m=19456 KiB, t=2, p=1. Lower memory needs a higher time cost.
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(7_168).default(19_456),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).max(10).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(16).default(1),
});

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: port.default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    TRUST_PROXY: trustProxy,
    SWAGGER_ENABLED: z.stringbool().optional(),
    /**
     * Protects /docs. Also the password of the test accounts for reviewers,
     * which exist only while it is set.
     */
    SWAGGER_PASSWORD: z.string().min(12).max(256).optional(),

    ...databaseEnvSchema.shape,

    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    MINIO_ENDPOINT: httpUrl,
    MINIO_REGION: z.string().min(1).default('us-east-1'),
    MINIO_ACCESS_KEY: z.string().min(1),
    MINIO_SECRET_KEY: z.string().min(1),
    MINIO_BUCKET_PUBLIC: bucket.default('gibe-public'),
    MINIO_BUCKET_PRIVATE: bucket.default('gibe-private'),
    MINIO_PUBLIC_BASE_URL: httpUrl,

    SESSION_SECRET: secret,
    SESSION_SECRET_PREVIOUS: secret.optional(),
    COOKIE_SECURE: z.stringbool().optional(),
    COOKIE_DOMAIN: z.string().min(1).optional(),

    STOREFRONT_ORIGIN: origin,
    ADMIN_ORIGIN: origin,
    /** The public address in a driver's SMS link. Left out: the storefront. */
    DRIVER_LINK_URL: origin.optional(),
    /** How long requests that led to nothing are kept once their orders are done. */
    DRIVER_REQUEST_KEEP_DAYS: positiveInt.max(365).default(7),

    /** The road distance calculator (`osrm` in docker-compose.yml). */
    OSRM_URL: httpUrl.default('http://localhost:5000'),

    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),

    CHAPA_BASE_URL: httpUrl.default('https://api.chapa.co/v1'),
    CHAPA_SECRET: z.string().min(1).optional(),
    CHAPA_SECRET_KEY: z.string().min(1).optional(),
    CHAPA_WEBHOOK_SECRET: z.string().min(1).optional(),
    CHAPA_WEBHOOK_URL: httpUrl.optional(),
    CHAPA_CALLBACK_URL: httpUrl.optional(),
    CHAPA_RETURN_URL: httpUrl.optional(),
    /** `test` saves messages without sending them. */
    SMS_MODE: z.enum(['test', 'live']).default('test'),
    SMS_PROVIDER: z.string().min(1).optional(),
    SMS_API_KEY: z.string().min(1).optional(),
    SMS_SENDER_ID: z.string().min(1).optional(),
    APPLICATION_NAME: z.string().min(1).default('gibe-api'),

    ...passwordHashEnvSchema.shape,

    // Default rate limit per client per route. Many Ethiopian mobile users share one IP (CGNAT).
    THROTTLE_TTL_MS: positiveInt.default(60_000),
    THROTTLE_LIMIT: positiveInt.default(300),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_SECRET'],
        message:
          'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
      });
    }
    if (env.SESSION_SECRET_PREVIOUS === env.SESSION_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET_PREVIOUS'],
        message: 'must differ from SESSION_SECRET',
      });
    }
    if (env.SMS_MODE === 'live') {
      if (!env.SMS_API_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_API_KEY'],
          message: 'must be set when SMS_MODE is live',
        });
      }
      if ((env.SMS_PROVIDER ?? 'AfroMessage') !== 'AfroMessage') {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_PROVIDER'],
          message: 'only AfroMessage can send messages',
        });
      }
      const link = new URL(env.DRIVER_LINK_URL ?? env.STOREFRONT_ORIGIN);
      if (['localhost', '127.0.0.1', '[::1]'].includes(link.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['DRIVER_LINK_URL'],
          message: 'must be an address phones can open when SMS_MODE is live',
        });
      }
    }
    if (env.NODE_ENV === 'production') {
      if (env.COOKIE_SECURE === false) {
        ctx.addIssue({
          code: 'custom',
          path: ['COOKIE_SECURE'],
          message: 'cannot be false in production',
        });
      }
      for (const key of [
        'STOREFRONT_ORIGIN',
        'ADMIN_ORIGIN',
        'DRIVER_LINK_URL',
      ] as const) {
        if (env[key]?.startsWith('http://')) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'must use https in production',
          });
        }
      }
      if (env.SWAGGER_ENABLED && !env.SWAGGER_PASSWORD) {
        ctx.addIssue({
          code: 'custom',
          path: ['SWAGGER_PASSWORD'],
          message: 'must be set when SWAGGER_ENABLED is true in production',
        });
      }
      if (!env.CHAPA_SECRET && !env.CHAPA_SECRET_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['CHAPA_SECRET'],
          message: 'must be set in production',
        });
      }
      if (!env.CHAPA_WEBHOOK_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['CHAPA_WEBHOOK_SECRET'],
          message: 'must be set in production',
        });
      }
    }
  })
  .transform((env) => ({
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
    SWAGGER_ENABLED:
      env.SWAGGER_ENABLED ??
      (env.NODE_ENV !== 'production' || env.SWAGGER_PASSWORD !== undefined),
    CHAPA_SECRET: env.CHAPA_SECRET ?? env.CHAPA_SECRET_KEY,
    /** Local test gateway when Chapa keys are missing outside production. */
    CHAPA_LOCAL:
      env.NODE_ENV !== 'production' &&
      !(env.CHAPA_SECRET ?? env.CHAPA_SECRET_KEY),
    CHAPA_WEBHOOK_SECRET:
      env.CHAPA_WEBHOOK_SECRET ??
      (env.NODE_ENV === 'production'
        ? env.CHAPA_WEBHOOK_SECRET
        : 'local-chapa-webhook-secret-not-for-production'),
    /** Secrets that verify signed cookies: the current one first, then the one being rotated out. */
    SESSION_SECRETS: [
      env.SESSION_SECRET,
      ...(env.SESSION_SECRET_PREVIOUS ? [env.SESSION_SECRET_PREVIOUS] : []),
    ] as const satisfies readonly string[],
    DRIVER_LINK_URL: env.DRIVER_LINK_URL ?? env.STOREFRONT_ORIGIN,
    /** CORS and CSRF allow-list. Drivers answer from the address in their link. */
    ALLOWED_ORIGINS: [
      ...new Set([
        env.STOREFRONT_ORIGIN,
        env.ADMIN_ORIGIN,
        ...(env.DRIVER_LINK_URL ? [env.DRIVER_LINK_URL] : []),
      ]),
    ],
  }));

export type Env = z.output<typeof envSchema>;
export type DatabaseEnv = z.output<typeof databaseEnvSchema>;
export type PasswordHashEnv = z.output<typeof passwordHashEnvSchema>;
