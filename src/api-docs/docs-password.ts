import type { IncomingMessage, ServerResponse } from 'node:http';
import { safeEqual } from '../common/crypto/tokens.js';

/** The name that goes with `SWAGGER_PASSWORD` in the browser's question. */
export const DOCS_USER = 'reviewer';

/** Asks for the password before any page or file of the documentation. */
export function docsPassword(password: string) {
  return (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): void => {
    response.setHeader('X-Robots-Tag', 'noindex');
    if (isAllowed(request.headers.authorization, password)) {
      next();
      return;
    }
    response.writeHead(401, {
      'WWW-Authenticate':
        'Basic realm="Gibe API documentation", charset="UTF-8"',
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end('Enter the name and password of the API documentation.');
  };
}

function isAllowed(header: string | undefined, password: string): boolean {
  const [scheme, encoded] = header?.split(' ') ?? [];
  if (scheme?.toLowerCase() !== 'basic' || !encoded) return false;
  const given = Buffer.from(encoded, 'base64').toString('utf8');
  return safeEqual(given, `${DOCS_USER}:${password}`);
}
