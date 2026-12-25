import type { IncomingMessage } from 'node:http';
import type { NodeJsonParserOptions } from '@nestjs/platform-node';

export type RequestWithRawBody = IncomingMessage & { rawBody?: Buffer };

/** JSON parser options that keep the original bytes for webhook HMAC. */
export function jsonBodyParserOptions(): NodeJsonParserOptions {
  return {
    limit: '1mb',
    verify: (req, _res, buffer) => {
      (req as RequestWithRawBody).rawBody = Buffer.from(buffer);
    },
  };
}

export function rawBodyOf(request: IncomingMessage): Buffer | undefined {
  return (request as RequestWithRawBody).rawBody;
}
