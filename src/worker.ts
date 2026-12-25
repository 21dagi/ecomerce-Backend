import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { EnvValidationError, loadEnv } from './config/env.js';
import { WorkerModule } from './worker.module.js';

async function bootstrap(): Promise<void> {
  process.env.APPLICATION_NAME ??= 'gibe-worker';
  loadEnv();

  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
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
