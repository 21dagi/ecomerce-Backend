import { z } from 'zod';
import { type SmsProvider, SmsRejectedError } from './sms-provider.js';

const URL = 'https://api.afromessage.com/api/send';
const TIMEOUT_MS = 15_000;

const Reply = z.object({
  acknowledge: z.string(),
  response: z
    .looseObject({ message_id: z.string().optional() })
    .optional()
    .catch(undefined),
});

/**
 * Not tried with a real account yet. The request follows a community client,
 * and the reply format is an assumption: check both against
 * https://afromessage.com/developers before setting `SMS_MODE=live`.
 */
export class AfroMessageProvider implements SmsProvider {
  readonly name = 'AfroMessage';

  constructor(
    private readonly apiKey: string,
    private readonly sender: string | undefined,
  ) {}

  async send(message: { to: string; text: string }) {
    const res = await fetch(URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        to: message.to,
        message: message.text,
        ...(this.sender ? { sender: this.sender } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 500 || res.status === 429) {
      throw new Error(`AfroMessage answered ${res.status}`);
    }
    if (!res.ok) {
      throw new SmsRejectedError(`AfroMessage answered ${res.status}`);
    }
    const reply = Reply.safeParse(await res.json().catch(() => null));
    if (!reply.success) {
      // It may have been sent, so another try could text the person twice.
      throw new SmsRejectedError('AfroMessage sent an unknown answer');
    }
    if (reply.data.acknowledge !== 'success') {
      throw new SmsRejectedError('AfroMessage refused the message');
    }
    return {
      status: 'sent' as const,
      messageId: reply.data.response?.message_id ?? null,
    };
  }
}
