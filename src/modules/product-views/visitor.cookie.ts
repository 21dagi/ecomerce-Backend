import { Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { signValue, unsignValue } from '../../common/crypto/signed-value.js';
import { randomToken, sha256Hex } from '../../common/crypto/tokens.js';
import { readCookie, VISITOR_COOKIE } from '../../common/http/cookies.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';

const TTL_SECONDS = 30 * 24 * 60 * 60;

/** Tells visitors apart without knowing who they are. */
@Injectable()
export class VisitorCookie {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  /** The hashed visitor number. A new visitor gets a cookie first. */
  resolve(request: NodeRequest, response: NodeResponse): string {
    const cookie = readCookie(request, VISITOR_COOKIE);
    const known = cookie && unsignValue(cookie, this.env.SESSION_SECRETS);
    if (known) return sha256Hex(known);
    const token = randomToken();
    this.adapterHost.httpAdapter.setCookie(
      response,
      VISITOR_COOKIE,
      signValue(token, this.env.SESSION_SECRETS[0]),
      {
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/',
        secure: this.env.COOKIE_SECURE,
        maxAge: TTL_SECONDS,
        ...(this.env.COOKIE_DOMAIN ? { domain: this.env.COOKIE_DOMAIN } : {}),
      },
    );
    return sha256Hex(token);
  }
}
