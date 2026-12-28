import type { SmsProvider } from './sms-provider.js';

/** Sends nothing. The message is saved, and staff can copy a driver's link. */
export class TestSmsProvider implements SmsProvider {
  readonly name = 'test';

  send() {
    return Promise.resolve({ status: 'test' as const, messageId: null });
  }
}
