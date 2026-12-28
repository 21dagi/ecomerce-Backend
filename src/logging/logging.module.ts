import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { LoggerModule, type Params } from 'nestjs-pino';
import { loggableUrl } from '../common/http/loggable-url.js';
import { ENV } from '../config/env.js';
import type { Env } from '../config/env.schema.js';

/** An incoming X-Request-Id is reused only if it is short and plain, so it can't inject into logs. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** Kept out of logs wherever they appear. */
const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
];

function requestId(request: IncomingMessage, response: ServerResponse): string {
  const incoming = request.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
      ? incoming
      : randomUUID();
  response.setHeader('X-Request-Id', id);
  return id;
}

interface SerializedRequest {
  id?: unknown;
  method?: string;
  url?: string;
  remoteAddress?: string;
  raw?: { ip?: string };
}

interface SerializedResponse {
  statusCode?: number;
}

function loggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: requestId,
      redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
      // A compact request shape: no headers, query or body.
      serializers: {
        req: (req: SerializedRequest) => ({
          id: req.id,
          method: req.method,
          url: loggableUrl(req.url),
          ip: req.raw?.ip ?? req.remoteAddress,
        }),
        res: (res: SerializedResponse) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, error) => {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      // Readiness probes poll every few seconds. Don't log their requests.
      autoLogging: {
        ignore: (req) => req.url?.startsWith('/health/') ?? false,
      },
      ...(env.NODE_ENV === 'development'
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                singleLine: true,
                translateTime: 'SYS:HH:MM:ss.l',
                ignore: 'pid,hostname',
              },
            },
          }
        : {}),
    },
  };
}

/**
 * JSON logs through pino. Every request gets an id (`X-Request-Id`, reused
 * from the proxy when valid), which comes back in the response and in error bodies.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: loggerParams,
    }),
  ],
})
export class LoggingModule {}
