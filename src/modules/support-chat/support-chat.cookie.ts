import { Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { signValue, unsignValue } from '../../common/crypto/signed-value.js';
import { readCookie, SUPPORT_CHAT_COOKIE } from '../../common/http/cookies.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';

const SUPPORT_CHAT_TTL_SECONDS = 30 * 24 * 60 * 60;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** HttpOnly cookie that resumes a shopper support thread. */
@Injectable()
export class SupportChatCookie {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  readThreadId(request: NodeRequest): string | null {
    const cookie = readCookie(request, SUPPORT_CHAT_COOKIE);
    if (!cookie) return null;
    const value = unsignValue(cookie, this.env.SESSION_SECRETS);
    return value && UUID_RE.test(value) ? value : null;
  }

  write(response: NodeResponse, threadId: string): void {
    this.adapterHost.httpAdapter.setCookie(
      response,
      SUPPORT_CHAT_COOKIE,
      signValue(threadId, this.env.SESSION_SECRETS[0]),
      { ...this.baseOptions(), maxAge: SUPPORT_CHAT_TTL_SECONDS },
    );
  }

  private baseOptions() {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      path: '/',
      secure: this.env.COOKIE_SECURE,
      ...(this.env.COOKIE_DOMAIN ? { domain: this.env.COOKIE_DOMAIN } : {}),
    };
  }
}
