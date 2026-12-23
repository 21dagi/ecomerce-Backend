import { Inject, Injectable } from '@nestjs/common';
import { unsignValue, signValue } from '../../../common/crypto/signed-value.js';
import { randomToken, sha256Hex } from '../../../common/crypto/tokens.js';
import type { ClientInfo } from '../../../common/http/client-info.js';
import { ENV } from '../../../config/env.js';
import type { Env } from '../../../config/env.schema.js';
import { SessionCache } from './session.cache.js';
import {
  SESSION_POLICIES,
  shouldExtend,
  slidingExpiry,
} from './session.policy.js';
import { SessionRepository } from './session.repository.js';
import type { LoadedSession, NewSession, UserKind } from './session.types.js';

/**
 * Server-side sessions. The cookie carries `token.HMAC(token)`; Postgres and
 * Redis store only `sha256(token)`. A cookie with a bad signature is rejected
 * before any lookup.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repository: SessionRepository,
    private readonly cache: SessionCache,
  ) {}

  async create(
    kind: UserKind,
    userId: string,
    client: ClientInfo,
  ): Promise<NewSession> {
    const policy = SESSION_POLICIES[kind];
    const now = Date.now();
    const token = randomToken();
    const absoluteExpiresAt =
      policy.absoluteTtlMs === null ? null : now + policy.absoluteTtlMs;
    const record = await this.repository.insert(
      {
        userKind: kind,
        userId,
        tokenHash: sha256Hex(token),
        expiresAt: slidingExpiry(policy, now, absoluteExpiresAt),
        absoluteExpiresAt,
        now,
      },
      client,
    );
    await this.cache.set(record, now);
    return {
      record,
      cookieValue: signValue(token, this.env.SESSION_SECRETS[0]),
    };
  }

  /** Resolves a cookie to a live session of `kind`, extending it when due. */
  async load(
    kind: UserKind,
    cookieValue: string | undefined,
  ): Promise<LoadedSession | null> {
    const tokenHash = this.tokenHashOf(cookieValue);
    if (!tokenHash) return null;

    const now = Date.now();
    let record = await this.cache.get(tokenHash);
    if (record === 'missing') return null;
    if (record === undefined) {
      const stored = await this.repository.findByTokenHash(tokenHash);
      if (!stored) {
        await this.cache.markMissing(tokenHash);
        return null;
      }
      record = stored;
      await this.cache.set(record, now);
    }

    if (record.userKind !== kind) return null;
    if (record.expiresAt <= now) {
      await this.destroyHash(tokenHash);
      return null;
    }

    const policy = SESSION_POLICIES[kind];
    if (!shouldExtend(policy, now, record)) {
      return { record, extended: false };
    }
    const extended = {
      ...record,
      expiresAt: slidingExpiry(policy, now, record.absoluteExpiresAt),
      lastExtendedAt: now,
    };
    await this.repository.extend(record.id, extended.expiresAt, now);
    await this.cache.set(extended, now);
    return { record: extended, extended: true };
  }

  /** Ends the session behind a cookie, if any. Idempotent. */
  async destroy(cookieValue: string | undefined): Promise<void> {
    const tokenHash = this.tokenHashOf(cookieValue);
    if (tokenHash) await this.destroyHash(tokenHash);
  }

  /** Ends every session of a user (staff disabled, password changed). */
  async revokeAllForUser(kind: UserKind, userId: string): Promise<void> {
    const hashes = await this.repository.deleteAllForUser(kind, userId);
    await this.cache.delete(hashes);
  }

  /** Cookie lifetime in seconds for a session record. */
  cookieMaxAgeSeconds(expiresAt: number): number {
    return Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  }

  private async destroyHash(tokenHash: string): Promise<void> {
    await this.repository.deleteByTokenHash(tokenHash);
    await this.cache.delete([tokenHash]);
  }

  private tokenHashOf(cookieValue: string | undefined): string | null {
    if (!cookieValue) return null;
    const token = unsignValue(cookieValue, this.env.SESSION_SECRETS);
    return token ? sha256Hex(token) : null;
  }
}
