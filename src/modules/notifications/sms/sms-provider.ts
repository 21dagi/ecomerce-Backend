/** Injection token of the provider chosen by `SMS_MODE`. */
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SmsProvider {
  /** Saved with every message. */
  readonly name: string;
  /** Resolves once the provider has taken the message. */
  send(message: { to: string; text: string }): Promise<{
    /** `sent`, or `test` when nothing left the building. */
    status: 'sent' | 'test';
    messageId: string | null;
  }>;
}

/** The provider refused the message, so sending it again would not help. */
export class SmsRejectedError extends Error {}
