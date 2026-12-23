import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../database/database.client.js';
import { DB } from '../../../database/database.tokens.js';
import { sessions } from '../../../database/schema/index.js';
import type { ClientInfo } from '../../../common/http/client-info.js';
import type { SessionRecord, UserKind } from './session.types.js';

const columns = {
  id: sessions.id,
  userKind: sessions.userKind,
  userId: sessions.userId,
  tokenHash: sessions.tokenHash,
  expiresAt: sessions.expiresAt,
  absoluteExpiresAt: sessions.absoluteExpiresAt,
  lastSeenAt: sessions.lastSeenAt,
};

type SessionRow = {
  id: string;
  userKind: UserKind;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  absoluteExpiresAt: Date | null;
  lastSeenAt: Date;
};

function toRecord(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userKind: row.userKind,
    userId: row.userId,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt.getTime(),
    absoluteExpiresAt: row.absoluteExpiresAt?.getTime() ?? null,
    lastExtendedAt: row.lastSeenAt.getTime(),
  };
}

/** Durable session rows. Postgres is the source of truth; Redis is a cache. */
@Injectable()
export class SessionRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(
    input: Omit<SessionRecord, 'id' | 'lastExtendedAt'> & { now: number },
    client: ClientInfo,
  ): Promise<SessionRecord> {
    const [row] = await this.db
      .insert(sessions)
      .values({
        userKind: input.userKind,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: new Date(input.expiresAt),
        absoluteExpiresAt:
          input.absoluteExpiresAt === null
            ? null
            : new Date(input.absoluteExpiresAt),
        ip: client.ip,
        userAgent: client.userAgent,
        createdAt: new Date(input.now),
        lastSeenAt: new Date(input.now),
      })
      .returning(columns);
    return toRecord(row!);
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const [row] = await this.db
      .select(columns)
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async extend(id: string, expiresAt: number, now: number): Promise<void> {
    await this.db
      .update(sessions)
      .set({ expiresAt: new Date(expiresAt), lastSeenAt: new Date(now) })
      .where(eq(sessions.id, id));
  }

  async deleteByTokenHash(tokenHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  /** Deletes every session of a user and returns their token hashes. */
  async deleteAllForUser(
    userKind: UserKind,
    userId: string,
  ): Promise<string[]> {
    const rows = await this.db
      .delete(sessions)
      .where(and(eq(sessions.userKind, userKind), eq(sessions.userId, userId)))
      .returning({ tokenHash: sessions.tokenHash });
    return rows.map((row) => row.tokenHash);
  }
}
