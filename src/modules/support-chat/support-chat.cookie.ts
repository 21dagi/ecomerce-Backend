import { Inject, Injectable } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { unsignValue } from '../../common/crypto/signed-value.js';
import { readCookie, SUPPORT_CHAT_COOKIE } from '../../common/http/cookies.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Cookie of a chat started before sign-in was required. It is only read, so
 * the shopper keeps that chat when they sign in. No new ones are set.
 */
@Injectable()
export class SupportChatCookie {
  constructor(@Inject(ENV) private readonly env: Env) {}

  readThreadId(request: NodeRequest): string | null {
    const cookie = readCookie(request, SUPPORT_CHAT_COOKIE);
    if (!cookie) return null;
    const value = unsignValue(cookie, this.env.SESSION_SECRETS);
    return value && UUID_RE.test(value) ? value : null;
  }
}
