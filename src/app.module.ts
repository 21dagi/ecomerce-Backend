import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter.js';
import { OriginCheckGuard } from './common/http/origin-check.guard.js';
import { ThrottlingModule } from './common/throttling/throttling.module.js';
import { createValidationPipe } from './common/validation/validation.pipe.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { AccessGuard } from './modules/identity/access/access.guard.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { StaffAuthModule } from './modules/staff-auth/staff-auth.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    // Infrastructure
    AppConfigModule,
    LoggingModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    ThrottlingModule,
    // Features
    IdentityModule,
    HealthModule,
    AuthModule,
    StaffAuthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    // Global guards run in this order: reject foreign origins, rate-limit, then
    // require each route's access policy (fail-closed: no policy, no access).
    { provide: APP_GUARD, useClass: OriginCheckGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
  ],
})
export class AppModule {}
