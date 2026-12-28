import { afterEach, describe, expect, it, vi } from 'vitest';
import { AfroMessageProvider } from './afromessage.provider.js';
import { createSmsProvider } from './sms-provider.factory.js';
import { SmsRejectedError } from './sms-provider.js';

const message = { to: '+251911000001', text: 'Hello' };

function answer(status: number, body: unknown) {
  const call = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json(body, { status }),
  );
  vi.stubGlobal('fetch', call);
  return call;
}

describe('AfroMessageProvider', () => {
  afterEach(() => vi.unstubAllGlobals());
  const provider = new AfroMessageProvider('secret-key', 'Gibe');

  it('sends the text with the key and sender', async () => {
    const call = answer(200, {
      acknowledge: 'success',
      response: { message_id: 'abc' },
    });
    expect(await provider.send(message)).toEqual({
      status: 'sent',
      messageId: 'abc',
    });
    const init = call.mock.calls[0]![1];
    expect(JSON.parse(init.body as string)).toEqual({
      to: message.to,
      message: 'Hello',
      sender: 'Gibe',
    });
    expect(init.headers).toMatchObject({ Authorization: 'Bearer secret-key' });
  });

  it('separates a refusal from a problem worth trying again', async () => {
    answer(200, { acknowledge: 'error', response: {} });
    await expect(provider.send(message)).rejects.toThrow(SmsRejectedError);
    answer(401, {});
    await expect(provider.send(message)).rejects.toThrow(SmsRejectedError);
    answer(503, {});
    await expect(provider.send(message)).rejects.not.toThrow(SmsRejectedError);
  });

  it('stays in test mode until it is switched on, even with a key', () => {
    const env = { SMS_API_KEY: 'key', SMS_SENDER_ID: undefined };
    expect(createSmsProvider({ ...env, SMS_MODE: 'test' }).name).toBe('test');
    expect(createSmsProvider({ ...env, SMS_MODE: 'live' }).name).toBe(
      'AfroMessage',
    );
  });
});
