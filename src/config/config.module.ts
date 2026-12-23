import { Global, Module } from '@nestjs/common';
import { ENV, loadEnv } from './env.js';

/** Provides the validated environment to every module under the `ENV` token. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: loadEnv }],
  exports: [ENV],
})
export class AppConfigModule {}
