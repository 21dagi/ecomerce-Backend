import type { Env } from '../../../config/env.schema.js';
import { AfroMessageProvider } from './afromessage.provider.js';
import type { SmsProvider } from './sms-provider.js';
import { TestSmsProvider } from './test-sms.provider.js';

/** A new provider goes here, and in the `SMS_PROVIDER` check of the env schema. */
export function createSmsProvider(
  env: Pick<Env, 'SMS_MODE' | 'SMS_API_KEY' | 'SMS_SENDER_ID'>,
): SmsProvider {
  return env.SMS_MODE === 'live' && env.SMS_API_KEY
    ? new AfroMessageProvider(env.SMS_API_KEY, env.SMS_SENDER_ID)
    : new TestSmsProvider();
}
