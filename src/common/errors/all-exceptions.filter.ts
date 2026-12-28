import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { loggableUrl } from '../http/loggable-url.js';
import { AppError } from './app-error.js';
import { ErrorCode } from './error-codes.js';
import { findPostgresError, PG_UNIQUE_VIOLATION } from './postgres-error.js';

interface ErrorBody {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

interface MappedError {
  status: number;
  body: ErrorBody;
}

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.AUTH_REQUIRED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.METHOD_NOT_ALLOWED]: ErrorCode.METHOD_NOT_ALLOWED,
  [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PAYLOAD_TOO_LARGE,
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
  [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.SERVICE_UNAVAILABLE,
};

/** Postgres SQLSTATE codes with a client-facing meaning. */
const PG_RETRYABLE = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '57014', // query_canceled (statement_timeout)
]);

/**
 * Last-resort mapping of every thrown value to one response shape:
 * `{ error: { code, message, details? }, requestId }`. 5xx errors are logged
 * with their stack. Their internals never reach the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionsFilter');

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const { httpAdapter } = this.adapterHost;
    const http = host.switchToHttp();
    // pino-http sets `id` from `genReqId` (see LoggingModule).
    const request = http.getRequest<{
      id?: string | number;
      method?: string;
      url?: string;
    }>();
    const response = http.getResponse<unknown>();
    const requestId = request.id === undefined ? undefined : String(request.id);

    const { status, body } = this.map(exception);
    const url = loggableUrl(request.url);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        { err: exception, requestId, method: request.method, url },
        `${request.method ?? ''} ${url ?? ''} failed with ${status}`,
      );
    }

    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.reply(response, { error: body, requestId }, status);
  }

  private map(exception: unknown): MappedError {
    if (exception instanceof AppError) {
      return {
        status: exception.status,
        body: {
          code: exception.code,
          message: exception.message,
          ...(exception.details === undefined
            ? {}
            : { details: exception.details }),
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        status,
        body: {
          code: STATUS_CODES[status] ?? ErrorCode.HTTP_ERROR,
          message:
            status >= HttpStatus.INTERNAL_SERVER_ERROR
              ? 'Internal server error.'
              : httpExceptionMessage(exception),
        },
      };
    }

    const pgCode = findPostgresError(exception)?.code;
    if (pgCode === PG_UNIQUE_VIOLATION) {
      return {
        status: HttpStatus.CONFLICT,
        body: {
          code: ErrorCode.CONFLICT,
          message: 'This record already exists.',
        },
      };
    }
    if (pgCode !== undefined && PG_RETRYABLE.has(pgCode)) {
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        body: {
          code: ErrorCode.SERVICE_UNAVAILABLE,
          message: 'The service is busy. Please try again.',
        },
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { code: ErrorCode.INTERNAL, message: 'Internal server error.' },
    };
  }
}

function httpExceptionMessage(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') {
    return response;
  }
  if (
    typeof response === 'object' &&
    response !== null &&
    'message' in response
  ) {
    const { message } = response;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.map(String).join('; ');
  }
  return exception.message;
}
