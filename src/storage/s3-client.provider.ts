import type { Provider } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';
import { ENV } from '../config/env.js';
import type { Env } from '../config/env.schema.js';

/** Injection token for the S3 client pointed at MinIO (`@Inject(S3_CLIENT) s3: S3Client`). */
export const S3_CLIENT = Symbol('S3_CLIENT');

export const s3ClientProvider: Provider = {
  provide: S3_CLIENT,
  inject: [ENV],
  useFactory: (env: Env): S3Client =>
    new S3Client({
      endpoint: env.MINIO_ENDPOINT,
      region: env.MINIO_REGION,
      // MinIO serves buckets by path (`host/bucket/key`), not by sub-domain.
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.MINIO_ACCESS_KEY,
        secretAccessKey: env.MINIO_SECRET_KEY,
      },
      // Only send or check checksums when an operation requires them. Some
      // S3-compatible servers reject the SDK's default CRC32 headers.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
};
