import { Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import {
  readCookie,
  SESSION_COOKIE_NAMES,
} from '../../../common/http/cookies.js';
import { ENV } from '../../../config/env.js';
import type { Env } from '../../../config/env.schema.js';
import type { UserKind } from './session.types.js';

/**
 * Writes and clears the session cookies: HttpOnly, SameSite=Lax, Path=/,
 * Secure per `COOKIE_SECURE`, optional `COOKIE_DOMAIN`.
 */
@Injectable()
export class SessionCookie {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  read(request: NodeRequest, kind: UserKind): string | undefined {
    return readCookie(request, SESSION_COOKIE_NAMES[kind]);
  }

  /** `maxAgeSeconds` is in seconds (Nest's adapter-agnostic cookie API). */
  set(
    response: NodeResponse,
    kind: UserKind,
    value: string,
    maxAgeSeconds: number,
  ): void {
    this.adapterHost.httpAdapter.setCookie(
      response,
      SESSION_COOKIE_NAMES[kind],
      value,
      {
        ...this.baseOptions(),
        maxAge: maxAgeSeconds,
      },
    );
  }

  clear(response: NodeResponse, kind: UserKind): void {
    this.adapterHost.httpAdapter.clearCookie(
      response,
      SESSION_COOKIE_NAMES[kind],
      this.baseOptions(),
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
