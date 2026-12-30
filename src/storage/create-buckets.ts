/**
 * Creates the two buckets in an existing MinIO, once, before the first use:
 * `pnpm buckets:create:prod`. Safe to run again. Locally, the `minio-init`
 * container does this.
 */
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketPolicyCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { loadEnv } from '../config/env.js';

async function run(): Promise<void> {
  const env = loadEnv();
  const s3 = new S3Client({
    endpoint: env.MINIO_ENDPOINT,
    region: env.MINIO_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.MINIO_ACCESS_KEY,
      secretAccessKey: env.MINIO_SECRET_KEY,
    },
  });
  const create = async (Bucket: string) => {
    try {
      await s3.send(new HeadBucketCommand({ Bucket }));
      return;
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      // Anything else is a wrong address or key, which creating would hide.
      if (status !== 404) {
        throw new Error(
          `MinIO did not accept the request (${status ?? 'no answer'}). Check MINIO_ENDPOINT, which must be the API address and not the console, and the two keys.`,
          { cause: error },
        );
      }
    }
    await s3.send(new CreateBucketCommand({ Bucket }));
  };

  await create(env.MINIO_BUCKET_PUBLIC);
  await create(env.MINIO_BUCKET_PRIVATE);
  // Anyone may open a picture by its address, but not list what is there.
  // The private bucket (bank receipts, licences) gets no such rule.
  await s3.send(
    new PutBucketPolicyCommand({
      Bucket: env.MINIO_BUCKET_PUBLIC,
      Policy: JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { AWS: ['*'] },
            Action: ['s3:GetObject'],
            Resource: [`arn:aws:s3:::${env.MINIO_BUCKET_PUBLIC}/*`],
          },
        ],
      }),
    }),
  );
  console.log(
    `Buckets ready: ${env.MINIO_BUCKET_PUBLIC} (public pictures), ${env.MINIO_BUCKET_PRIVATE} (private)`,
  );
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
