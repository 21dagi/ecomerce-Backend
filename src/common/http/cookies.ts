import { parseCookie } from 'cookie';

/** Cookie names of the two principals. A customer cookie never authorizes `/admin`. */
export const SESSION_COOKIE_NAMES = {
  customer: 'gibe_customer_session',
  staff: 'gibe_staff_session',
} as const;

/** Guest shopper cart. Signed like a session cookie; Redis stores only the hash. */
export const GUEST_CART_COOKIE = 'gibe_guest_cart';

/** Support chat thread. Signed thread id so a guest can resume the same chat. */
export const SUPPORT_CHAT_COOKIE = 'gibe_support_chat';

/** Random visitor number, only used to count a visitor once. */
export const VISITOR_COOKIE = 'gibe_visitor';

interface RequestWithHeaders {
  headers: { cookie?: string | undefined };
}

type CookieJar = Readonly<Record<string, string | undefined>>;

// Each request's Cookie header is parsed once, however many readers ask.
const parsedCookies = new WeakMap<object, CookieJar>();

/** Returns a request cookie, or `undefined` when it was not sent. */
export function readCookie(
  request: RequestWithHeaders,
  name: string,
): string | undefined {
  let jar = parsedCookies.get(request);
  if (!jar) {
    const header = request.headers.cookie;
    jar = header ? parseCookie(header) : {};
    parsedCookies.set(request, jar);
  }
  return Object.hasOwn(jar, name) ? jar[name] : undefined;
}
