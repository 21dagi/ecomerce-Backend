import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { S3_CLIENT } from '../../storage/s3-client.provider.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import type { StartUploadBody } from './dto/start-upload.body.js';
import { MEDIA_UPLOADED, type MediaUploadedEvent } from './media.events.js';
import { MediaRepository } from './media.repository.js';

const MAX_BYTES = 5_000_000;
const SIGNED_TTL_SECONDS = 120;
const UNUSED_UPLOAD_MS = 24 * 60 * 60_000;

type FileMime = StartUploadBody['mimeType'] | 'application/pdf';

/** Who uploaded a private file. Only they can attach it. */
export interface Uploader {
  kind: 'staff' | 'customer';
  id: string;
}

const MIME_EXT: Record<FileMime, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Files that never get a public URL, and how each is named to its uploader. */
const PRIVATE_UPLOADS = {
  driver_licence: {
    folder: 'driver-licence',
    name: 'licence',
    formats: 'JPEG, PNG, WebP or PDF licence',
  },
  feedback: {
    folder: 'feedback',
    name: 'photo',
    formats: 'JPEG, PNG or WebP photo',
  },
  refund: {
    folder: 'refund',
    name: 'photo',
    formats: 'JPEG, PNG or WebP photo',
  },
} as const;

export type PrivateUploadKind = keyof typeof PRIVATE_UPLOADS;

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    @Inject(ENV) private readonly env: Env,
    private readonly media: MediaRepository,
    private readonly events: EventEmitter2,
  ) {}

  async startUpload(body: StartUploadBody, staff: StaffPrincipal) {
    if (body.byteSize > MAX_BYTES) {
      throw new AppError(
        ErrorCode.PAYLOAD_TOO_LARGE,
        HttpStatus.PAYLOAD_TOO_LARGE,
        'The image must be smaller than 5 MB.',
      );
    }
    if (body.kind === 'ad' && body.mimeType === 'image/jpeg') {
      throw new AppError(
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Ad images must be PNG or WebP so transparency is kept.',
      );
    }

    const objectKey = `${body.kind}/${randomUUID()}.${MIME_EXT[body.mimeType]}`;
    const bucket = this.env.MINIO_BUCKET_PUBLIC;
    const row = await this.media.insert({
      kind: body.kind,
      bucket,
      objectKey,
      url: '',
      mimeType: body.mimeType,
      byteSize: body.byteSize,
      hasAlpha: false,
      uploadedByKind: 'staff',
      uploadedBy: staff.staffId,
    });

    const uploadUrl = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: body.mimeType,
      }),
      { expiresIn: SIGNED_TTL_SECONDS },
    );

    return {
      id: row.id,
      uploadUrl,
      mimeType: body.mimeType,
      expiresIn: SIGNED_TTL_SECONDS,
      headers: { 'Content-Type': body.mimeType },
    };
  }

  async confirm(id: string, staff: StaffPrincipal, ip: string | null) {
    const row = await this.media.findById(id);
    if (!row || row.uploadedBy !== staff.staffId) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That upload was not found.',
      );
    }
    if (row.url) {
      return { id: row.id, url: row.url, mimeType: row.mimeType };
    }

    const head = await this.headObject(row.bucket, row.objectKey);
    if (!head) {
      throw new AppError(
        ErrorCode.MEDIA_UPLOAD_INCOMPLETE,
        HttpStatus.CONFLICT,
        'The image has not reached storage yet. Upload it again.',
      );
    }
    if (head.byteSize === 0 || head.byteSize > MAX_BYTES) {
      throw new AppError(
        ErrorCode.PAYLOAD_TOO_LARGE,
        HttpStatus.PAYLOAD_TOO_LARGE,
        'The image must be smaller than 5 MB.',
      );
    }

    const detected = await this.detectStoredMime(row.bucket, row.objectKey);
    if (!detected || detected !== row.mimeType) {
      throw new AppError(
        ErrorCode.MEDIA_TYPE_MISMATCH,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Upload a JPEG, PNG or WebP image.',
      );
    }
    if (row.kind === 'ad' && detected === 'image/jpeg') {
      throw new AppError(
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Ad images must be PNG or WebP so transparency is kept.',
      );
    }

    const url = `${this.env.MINIO_PUBLIC_BASE_URL.replace(/\/$/, '')}/${row.objectKey}`;
    const confirmed = await this.media.confirm(
      id,
      {
        url,
        mimeType: detected,
        byteSize: head.byteSize,
        hasAlpha: detected === 'image/png' || detected === 'image/webp',
      },
      { staffUserId: staff.staffId, ip },
      row.kind,
    );

    const event: MediaUploadedEvent = {
      id: confirmed.id,
      kind: confirmed.kind as MediaUploadedEvent['kind'],
      objectKey: confirmed.objectKey,
    };
    this.events.emit(MEDIA_UPLOADED, event);

    return {
      id: confirmed.id,
      url: confirmed.url,
      mimeType: confirmed.mimeType,
    };
  }

  async startPrivateReceipt(
    mimeType: StartUploadBody['mimeType'],
    byteSize: number,
    paymentId: string,
  ) {
    if (byteSize > MAX_BYTES) {
      throw new AppError(
        ErrorCode.PAYLOAD_TOO_LARGE,
        HttpStatus.PAYLOAD_TOO_LARGE,
        'The image must be smaller than 5 MB.',
      );
    }
    const objectKey = `receipt/${randomUUID()}.${MIME_EXT[mimeType]}`;
    const bucket = this.env.MINIO_BUCKET_PRIVATE;
    const row = await this.media.insert({
      kind: 'receipt',
      bucket,
      objectKey,
      url: '',
      mimeType,
      byteSize,
      hasAlpha: false,
      uploadedByKind: 'customer',
      uploadedBy: paymentId,
    });
    const uploadUrl = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: mimeType,
      }),
      { expiresIn: SIGNED_TTL_SECONDS },
    );
    return {
      id: row.id,
      uploadUrl,
      mimeType,
      expiresIn: SIGNED_TTL_SECONDS,
      headers: { 'Content-Type': mimeType },
    };
  }

  async confirmPrivateReceipt(id: string, paymentId: string) {
    const row = await this.media.findById(id);
    if (!row || row.kind !== 'receipt' || row.uploadedBy !== paymentId) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That upload was not found.',
      );
    }
    const head = await this.headObject(row.bucket, row.objectKey);
    if (!head) {
      throw new AppError(
        ErrorCode.MEDIA_UPLOAD_INCOMPLETE,
        HttpStatus.CONFLICT,
        'The image has not reached storage yet. Upload it again.',
      );
    }
    const detected = await this.detectStoredMime(row.bucket, row.objectKey);
    if (!detected || detected !== row.mimeType) {
      throw new AppError(
        ErrorCode.MEDIA_TYPE_MISMATCH,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'Upload a JPEG, PNG or WebP image.',
      );
    }
    await this.media.confirmPrivate(id, {
      url: '',
      mimeType: detected,
      byteSize: head.byteSize,
      hasAlpha: false,
    });
    return { id: row.id };
  }

  /** Starts a private upload. Attach the id once the file is stored. */
  async startPrivateUpload(
    kind: PrivateUploadKind,
    body: { mimeType: FileMime; byteSize: number },
    uploader: Uploader,
  ) {
    const objectKey = `${PRIVATE_UPLOADS[kind].folder}/${randomUUID()}.${MIME_EXT[body.mimeType]}`;
    const bucket = this.env.MINIO_BUCKET_PRIVATE;
    const row = await this.media.insert({
      kind,
      bucket,
      objectKey,
      mimeType: body.mimeType,
      byteSize: body.byteSize,
      uploadedByKind: uploader.kind,
      uploadedBy: uploader.id,
    });
    const uploadUrl = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: body.mimeType,
      }),
      { expiresIn: SIGNED_TTL_SECONDS },
    );
    return {
      id: row.id,
      uploadUrl,
      expiresIn: SIGNED_TTL_SECONDS,
      headers: { 'Content-Type': body.mimeType },
    };
  }

  /**
   * Checks a private file before it is attached: the caller uploaded it, it
   * reached storage, and its bytes are what the upload said.
   */
  async requirePrivateUpload(
    kind: PrivateUploadKind,
    id: string,
    uploader: Uploader,
  ): Promise<void> {
    const { name, formats } = PRIVATE_UPLOADS[kind];
    const row = await this.media.findById(id);
    if (
      row?.kind !== kind ||
      row.uploadedByKind !== uploader.kind ||
      row.uploadedBy !== uploader.id
    ) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        `That ${name} upload was not found. Upload it again.`,
      );
    }
    const head = await this.headObject(row.bucket, row.objectKey);
    if (!head) {
      throw new AppError(
        ErrorCode.MEDIA_UPLOAD_INCOMPLETE,
        HttpStatus.CONFLICT,
        `The ${name} has not reached storage yet. Upload it again.`,
      );
    }
    if (head.byteSize > MAX_BYTES) {
      throw new AppError(
        ErrorCode.PAYLOAD_TOO_LARGE,
        HttpStatus.PAYLOAD_TOO_LARGE,
        `The ${name} must be smaller than 5 MB.`,
      );
    }
    const detected =
      head.byteSize > 0
        ? await this.detectStoredMime(row.bucket, row.objectKey)
        : null;
    if (detected !== row.mimeType) {
      throw new AppError(
        ErrorCode.MEDIA_TYPE_MISMATCH,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        `Upload a ${formats}.`,
      );
    }
  }

  async signedPrivateUpload(kind: PrivateUploadKind, id: string) {
    const row = await this.media.findById(id);
    if (row?.kind !== kind) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        `That ${PRIVATE_UPLOADS[kind].name} was not found.`,
      );
    }
    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: row.bucket,
        Key: row.objectKey,
        // The checked type, not whatever type the uploader sent.
        ResponseContentType: row.mimeType,
      }),
      { expiresIn: SIGNED_TTL_SECONDS },
    );
    return { url, mimeType: row.mimeType, expiresIn: SIGNED_TTL_SECONDS };
  }

  /** Removes a replaced licence. A failure is logged: the driver is saved. */
  async deleteLicence(id: string): Promise<void> {
    try {
      const row = await this.media.findById(id);
      if (row?.kind !== 'driver_licence') return;
      await this.s3.send(
        new DeleteObjectCommand({ Bucket: row.bucket, Key: row.objectKey }),
      );
      await this.media.delete(id);
    } catch (error) {
      this.logger.warn(
        `Licence ${id} was not deleted: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  /**
   * Removes private files that nothing uses a day after the upload: the form
   * was never sent. Run by the worker.
   */
  async sweepUnusedUploads(now = new Date()): Promise<void> {
    const before = new Date(now.getTime() - UNUSED_UPLOAD_MS);
    for (const id of await this.media.unusedUploadIds(before)) {
      try {
        await this.media.deleteUnusedUpload(id, (row) =>
          this.s3.send(
            new DeleteObjectCommand({ Bucket: row.bucket, Key: row.objectKey }),
          ),
        );
      } catch (error) {
        this.logger.warn(
          `Unused upload ${id} was not deleted: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }
  }

  async signedPrivateUrl(id: string) {
    const row = await this.media.findById(id);
    if (!row || row.bucket !== this.env.MINIO_BUCKET_PRIVATE) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That receipt was not found.',
      );
    }
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: row.bucket, Key: row.objectKey }),
      { expiresIn: SIGNED_TTL_SECONDS },
    );
  }

  async requirePublicImage(id: string) {
    const row = await this.media.findById(id);
    if (
      !row ||
      row.bucket !== this.env.MINIO_BUCKET_PUBLIC ||
      row.url.length === 0
    ) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That image was not found.',
      );
    }
    return row;
  }

  private async headObject(bucket: string, key: string) {
    try {
      const result = await this.s3.send(
        new HeadObjectCommand({ Bucket: bucket, Key: key }),
      );
      return { byteSize: result.ContentLength ?? 0 };
    } catch {
      return null;
    }
  }

  private async detectStoredMime(bucket: string, key: string) {
    const result = await this.s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        Range: 'bytes=0-15',
      }),
    );
    const bytes = await readPrefix(result.Body);
    return detectMime(bytes);
  }
}

async function readPrefix(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (
    typeof body === 'object' &&
    'transformToByteArray' in body &&
    typeof body.transformToByteArray === 'function'
  ) {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function detectMime(bytes: Buffer): FileMime | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'application/pdf';
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}
