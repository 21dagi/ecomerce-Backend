import { Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { signValue, unsignValue } from '../../common/crypto/signed-value.js';
import { randomToken, sha256Hex } from '../../common/crypto/tokens.js';
import { GUEST_CART_COOKIE, readCookie } from '../../common/http/cookies.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';

const GUEST_TTL_SECONDS = 14 * 24 * 60 * 60;

/**
 * HttpOnly guest cart cookie. The browser holds a signed token; Redis and
 * `guest_identities` store only `sha256(token)`.
 */
@Injectable()
export class GuestCartCookie {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  readHash(request: NodeRequest): string | null {
    const cookie = readCookie(request, GUEST_CART_COOKIE);
    if (!cookie) return null;
    const token = unsignValue(cookie, this.env.SESSION_SECRETS);
    return token ? sha256Hex(token) : null;
  }

  issue(response: NodeResponse): { tokenHash: string } {
    const token = randomToken();
    this.write(response, signValue(token, this.env.SESSION_SECRETS[0]));
    return { tokenHash: sha256Hex(token) };
  }

  slide(request: NodeRequest, response: NodeResponse): void {
    const cookie = readCookie(request, GUEST_CART_COOKIE);
    if (cookie) this.write(response, cookie);
  }

  clear(response: NodeResponse): void {
    this.adapterHost.httpAdapter.clearCookie(
      response,
      GUEST_CART_COOKIE,
      this.baseOptions(),
    );
  }

  ttlSeconds(): number {
    return GUEST_TTL_SECONDS;
  }

  private write(response: NodeResponse, value: string): void {
    this.adapterHost.httpAdapter.setCookie(
      response,
      GUEST_CART_COOKIE,
      value,
      { ...this.baseOptions(), maxAge: GUEST_TTL_SECONDS },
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
