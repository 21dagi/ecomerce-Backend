import {
  Global,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';
import { S3_CLIENT, s3ClientProvider } from './s3-client.provider.js';

/** Object storage (MinIO through the S3 API). Image bytes never go into Postgres. */
@Global()
@Module({
  providers: [s3ClientProvider],
  exports: [S3_CLIENT],
})
export class StorageModule implements OnApplicationShutdown {
  constructor(@Inject(S3_CLIENT) private readonly s3: S3Client) {}

  onApplicationShutdown(): void {
    this.s3.destroy();
  }
}
