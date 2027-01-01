import { NestFactory } from '@nestjs/core';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Logger } from 'nestjs-pino';
import { setupApiDocs } from './api-docs/api-docs.js';
import { AppModule } from './app.module.js';
import { EnvValidationError, loadEnv } from './config/env.js';

async function bootstrap(): Promise<void> {
  // Validate the environment before anything connects. Bad config stops startup.
  const env = loadEnv();

  const app = await NestFactory.create<NestNodeApplication>(
    AppModule,
    new NodeAdapter({ trustProxy: env.TRUST_PROXY }),
    {
      bufferLogs: true,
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

  app.useLogger(app.get(Logger));
  app.useBodyParser('json', { limit: '1mb' });
  // Close the database pool, Redis and the S3 client on SIGTERM / SIGINT.
  app.enableShutdownHooks();

  if (env.SWAGGER_ENABLED) {
    setupApiDocs(app, env);
  }

  await app.listen(env.PORT, env.HOST);
}

try {
  await bootstrap();
} catch (error) {
  if (error instanceof EnvValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
