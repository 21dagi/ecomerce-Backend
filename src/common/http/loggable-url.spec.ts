import { expect, it } from 'vitest';
import { loggableUrl } from './loggable-url.js';

it("keeps the code of a driver's link out of the logs", () => {
  expect(loggableUrl('/driver-requests/abc_123-X/accept?x=1')).toBe(
    '/driver-requests/[redacted]/accept?x=1',
  );
  expect(loggableUrl('/admin/orders')).toBe('/admin/orders');
  expect(loggableUrl(undefined)).toBeUndefined();
});
