import { NestFactory } from '@nestjs/core';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';

// Next.js runs on 3001 in development; the API stays on 4000 so they never collide.
const DEFAULT_PORT = 4000;

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestNodeApplication>(
    AppModule,
    new NodeAdapter(),
  );

  // Close the database pool and Redis clients cleanly on SIGTERM / SIGINT.
  app.enableShutdownHooks();

  await app.listen(Number(process.env.PORT ?? DEFAULT_PORT), '0.0.0.0');
}

await bootstrap();
