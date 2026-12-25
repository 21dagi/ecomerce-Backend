import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  mediaFiles,
  outboxEvents,
} from '../../database/schema/index.js';

export type MediaRow = typeof mediaFiles.$inferSelect;

@Injectable()
export class MediaRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(row: typeof mediaFiles.$inferInsert) {
    const [created] = await this.db.insert(mediaFiles).values(row).returning();
    return created!;
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, id))
      .limit(1);
    return row ?? null;
  }

  confirm(
    id: string,
    values: Pick<MediaRow, 'url' | 'mimeType' | 'byteSize' | 'hasAlpha'>,
    meta: { staffUserId: string; ip: string | null },
    kind: MediaRow['kind'],
  ): Promise<MediaRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(mediaFiles)
        .set(values)
        .where(eq(mediaFiles.id, id))
        .returning();
      await tx.insert(auditLogs).values({
        staffUserId: meta.staffUserId,
        action: 'media.uploaded',
        entity: 'media',
        entityId: id,
        after: {
          kind,
          objectKey: row!.objectKey,
          mimeType: row!.mimeType,
          byteSize: row!.byteSize,
        },
        ip: meta.ip,
      });
      if (kind === 'product' || kind === 'ad') {
        await tx.insert(outboxEvents).values({
          topic: 'media.optimize',
          payload: { mediaId: id, kind, objectKey: row!.objectKey },
        });
      }
      return row!;
    });
  }

  async confirmPrivate(
    id: string,
    values: Pick<MediaRow, 'url' | 'mimeType' | 'byteSize' | 'hasAlpha'>,
  ) {
    const [row] = await this.db
      .update(mediaFiles)
      .set(values)
      .where(eq(mediaFiles.id, id))
      .returning();
    return row!;
  }
}
