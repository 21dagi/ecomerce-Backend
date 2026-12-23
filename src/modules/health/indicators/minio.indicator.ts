import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { ENV } from '../../../config/env.js';
import type { Env } from '../../../config/env.schema.js';
import { S3_CLIENT } from '../../../storage/s3-client.provider.js';
import { checkDependency } from './check-dependency.js';

/** Ready only when both buckets exist and the credentials can reach them. */
@Injectable()
export class MinioHealthIndicator {
  private readonly logger = new Logger(MinioHealthIndicator.name);
  private readonly buckets: readonly string[];

  constructor(
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    @Inject(ENV) env: Env,
    private readonly health: HealthIndicatorService,
  ) {
    this.buckets = [env.MINIO_BUCKET_PUBLIC, env.MINIO_BUCKET_PRIVATE];
  }

  isHealthy(key = 'minio') {
    return checkDependency(this.health, this.logger, key, async (signal) => {
      await Promise.all(
        this.buckets.map((bucket) =>
          this.s3.send(new HeadBucketCommand({ Bucket: bucket }), {
            abortSignal: signal,
          }),
        ),
      );
    });
  }
}
