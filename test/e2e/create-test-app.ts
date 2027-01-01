import type { Type } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { setupApiDocs } from '../../src/api-docs/api-docs.js';
import { AppModule } from '../../src/app.module.js';
import type { Env } from '../../src/config/env.schema.js';
import { ENV } from '../../src/config/env.js';
import type { Database } from '../../src/database/database.client.js';
import { DB } from '../../src/database/database.tokens.js';
import { GoogleIdTokenVerifier } from '../../src/modules/auth/google-id-token.verifier.js';
import { RolePermissionsService } from '../../src/modules/identity/access/role-permissions.service.js';
import { RoadDistanceClient } from '../../src/modules/locations/road-distance.client.js';
import { REDIS } from '../../src/redis/redis.tokens.js';
import { applyTestEnv } from './test-env.js';

export interface TestAppOptions {
  controllers?: Type<unknown>[];
  googleVerifier?: Pick<GoogleIdTokenVerifier, 'verifyCode'>;
  /** Stands in for the osrm container. */
  roads?: Pick<RoadDistanceClient, 'distances' | 'isNearRoad'>;
  /** Serves /docs with this password. */
  docsPassword?: string;
}

export interface TestAppContext {
  app: NestNodeApplication;
  db: Database;
  redis: Redis;
  env: Env;
  http: ReturnType<typeof request>;
  resetState: () => Promise<void>;
  close: () => Promise<void>;
}

export async function createTestApp(
  options: TestAppOptions = {},
): Promise<TestAppContext> {
  applyTestEnv();
  if (options.docsPassword) {
    process.env.SWAGGER_ENABLED = 'true';
    process.env.SWAGGER_PASSWORD = options.docsPassword;
  }

  const builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  });

  if (options.googleVerifier) {
    builder
      .overrideProvider(GoogleIdTokenVerifier)
      .useValue(options.googleVerifier);
  }

  if (options.roads) {
    builder.overrideProvider(RoadDistanceClient).useValue(options.roads);
  }

  const moduleRef = await builder.compile();
  const env = moduleRef.get<Env>(ENV);
  const app = moduleRef.createNestApplication<NestNodeApplication>(
    new NodeAdapter({ trustProxy: env.TRUST_PROXY }),
    {
      logger: false,
      rawBody: true,
      cors: {
        origin: env.ALLOWED_ORIGINS,
        credentials: true,
        methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Content-Type', 'Idempotency-Key', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id', 'Retry-After'],
        maxAge: 600,
      },
    },
  );
  app.useBodyParser('json', { limit: '1mb' });
  if (env.SWAGGER_ENABLED) setupApiDocs(app, env);
  await app.init();

  const db = app.get<Database>(DB);
  const redis = app.get<Redis>(REDIS);
  const rolePermissions = app.get(RolePermissionsService);

  const resetState = async () => {
    const result = await db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename <> '__drizzle_migrations'
    `);
    const rows = Array.isArray(result) ? result : result.rows;
    const names = rows.map((r) => `"${r.tablename}"`);
    if (names.length > 0) {
      await db.execute(
        sql.raw(`TRUNCATE TABLE ${names.join(', ')} RESTART IDENTITY CASCADE`),
      );
    }
    await redis.flushdb();
    rolePermissions.invalidate();
  };

  return {
    app,
    db,
    redis,
    env,
    http: request(app.getHttpServer()),
    resetState,
    close: () => app.close(),
  };
}
