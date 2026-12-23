import type { HttpStatus } from '@nestjs/common';
import type { ErrorCode } from './error-codes.js';

/**
 * An expected failure with a stable code, an HTTP status, and a message that
 * is safe to show the client. Throw it from services. The global filter turns
 * it into `{ error: { code, message, details }, requestId }`.
 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: HttpStatus,
    message: string,
    /** Extra data for the client, e.g. field issues or the current available quantity. */
    readonly details?: unknown,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'AppError';
  }
}
