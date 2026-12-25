import { type ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { AppError } from './app-error.js';
import { ErrorCode } from './error-codes.js';

function createFilterHarness() {
  const reply = vi.fn();
  const end = vi.fn();
  const adapterHost = {
    httpAdapter: {
      isHeadersSent: vi.fn().mockReturnValue(false),
      reply,
      end,
    },
  } as unknown as HttpAdapterHost;

  const filter = new AllExceptionsFilter(adapterHost);
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ id: 'req-123', method: 'POST', url: '/auth/login' }),
      getResponse: () => ({}),
    }),
  } as unknown as ArgumentsHost;

  return { filter, host, reply };
}

describe('AllExceptionsFilter', () => {
  it('formats AppError with code, message, details, and requestId', () => {
    const { filter, host, reply } = createFilterHarness();
    filter.catch(
      new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Validation failed.',
        [{ path: 'email', message: 'Invalid email' }],
      ),
      host,
    );

    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      {
        error: {
          code: ErrorCode.VALIDATION_FAILED,
          message: 'Validation failed.',
          details: [{ path: 'email', message: 'Invalid email' }],
        },
        requestId: 'req-123',
      },
      HttpStatus.BAD_REQUEST,
    );
  });

  it('maps HttpException (such as 429 Throttler) and hides 5xx messages', () => {
    const { filter, host, reply } = createFilterHarness();
    filter.catch(
      new HttpException('Too Many Requests', HttpStatus.TOO_MANY_REQUESTS),
      host,
    );
    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      {
        error: {
          code: ErrorCode.RATE_LIMITED,
          message: 'Too Many Requests',
        },
        requestId: 'req-123',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );

    filter.catch(
      new HttpException(
        'sensitive internal detail',
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
      host,
    );
    expect(reply).toHaveBeenLastCalledWith(
      expect.anything(),
      {
        error: {
          code: ErrorCode.HTTP_ERROR,
          message: 'Internal server error.',
        },
        requestId: 'req-123',
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  });

  it('maps Postgres 23505 unique violation to 409 CONFLICT', () => {
    const { filter, host, reply } = createFilterHarness();
    const drizzleWrapped = Object.assign(new Error('Failed query'), {
      cause: { code: '23505' },
    });
    filter.catch(drizzleWrapped, host);

    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      {
        error: {
          code: ErrorCode.CONFLICT,
          message: 'This record already exists.',
        },
        requestId: 'req-123',
      },
      HttpStatus.CONFLICT,
    );
  });

  it('maps unknown errors to 500 INTERNAL without leaking details', () => {
    const { filter, host, reply } = createFilterHarness();
    filter.catch(new Error('database password leaked'), host);

    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      {
        error: {
          code: ErrorCode.INTERNAL,
          message: 'Internal server error.',
        },
        requestId: 'req-123',
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  });
});
