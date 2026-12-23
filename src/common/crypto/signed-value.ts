import { hmacSha256, safeEqual } from './tokens.js';

/**
 * Signed values have the form `value.signature`, where the signature is the
 * base64url HMAC-SHA256 of `value`. `value` must not contain `.`. Base64url
 * tokens never do.
 */
export function signValue(value: string, secret: string): string {
  return `${value}.${hmacSha256(secret, value)}`;
}

/**
 * Returns the value if its signature matches one of `secrets`, else `null`.
 * Accepting a list lets a secret be rotated: new values are signed with the
 * first, and values signed with the previous one stay valid until they expire.
 */
export function unsignValue(
  signed: string,
  secrets: readonly string[],
): string | null {
  const separator = signed.lastIndexOf('.');
  if (separator <= 0 || separator === signed.length - 1) {
    return null;
  }
  const value = signed.slice(0, separator);
  const signature = signed.slice(separator + 1);
  for (const secret of secrets) {
    if (safeEqual(signature, hmacSha256(secret, value))) {
      return value;
    }
  }
  return null;
}
