import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { AppError } from '../errors/app-error.js';
import { ErrorCode } from '../errors/error-codes.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Server-to-server callbacks are authenticated by HMAC, not by cookies. */
const EXEMPT_PATH_PREFIXES = ['/webhooks/'];

/**
 * CSRF protection for cookie-authenticated writes (global guard). A
 * state-changing request is rejected when:
 * - its `Origin` (or else `Referer`) is present and not on the allow-list, or
 * - it carries neither and the browser marks it `Sec-Fetch-Site: cross-site`.
 *
 * Requests with no browser headers at all, such as server-side proxies or
 * CLI tools, pass. They cannot carry a victim's cookies. A proxy in front
 * of the API, such as the Next.js `/api/proxy`, must forward `Origin`.
 *
 * While the documentation is on, its page may write too. It has the address of
 * the API itself, so this is never another site.
 */
@Injectable()
export class OriginCheckGuard implements CanActivate {
  private readonly allowedOrigins: ReadonlySet<string>;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.allowedOrigins = new Set(env.ALLOWED_ORIGINS);
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }
    const request = context.switchToHttp().getRequest<NodeRequest>();
    if (
      SAFE_METHODS.has(request.method ?? 'GET') ||
      EXEMPT_PATH_PREFIXES.some((prefix) => request.path.startsWith(prefix))
    ) {
      return true;
    }

    const origin = headerValue(request, 'origin') ?? refererOrigin(request);
    if (origin !== undefined) {
      if (this.allowedOrigins.has(origin) || this.isOwnPage(origin, request)) {
        return true;
      }
      throw rejected();
    }
    if (headerValue(request, 'sec-fetch-site') === 'cross-site') {
      throw rejected();
    }
    return true;
  }

  private isOwnPage(origin: string, request: NodeRequest): boolean {
    const host = headerValue(request, 'host');
    if (!this.env.SWAGGER_ENABLED || !host) return false;
    return (
      origin === `https://${host}` ||
      (this.env.NODE_ENV !== 'production' && origin === `http://${host}`)
    );
  }
}

function headerValue(request: NodeRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The origin part of `Referer`, or `'null'` (never allowed) when it does not parse. */
function refererOrigin(request: NodeRequest): string | undefined {
  const referer = headerValue(request, 'referer');
  if (referer === undefined) {
    return undefined;
  }
  try {
    return new URL(referer).origin;
  } catch {
    return 'null';
  }
}

function rejected(): AppError {
  return new AppError(
    ErrorCode.ORIGIN_REJECTED,
    HttpStatus.FORBIDDEN,
    'Request origin is not allowed.',
  );
}
