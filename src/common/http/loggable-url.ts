/** Hides the code in a driver's link, which works like a password. */
export function loggableUrl(url: string | undefined): string | undefined {
  return url?.replace(/(\/driver-requests\/)[^/?]+/, '$1[redacted]');
}
