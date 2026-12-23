import { Module } from '@nestjs/common';

/**
 * Root module. Infrastructure (config, database, Redis, logging, health) and
 * feature modules are registered here as they are added.
 */
@Module({
  imports: [],
})
export class AppModule {}
