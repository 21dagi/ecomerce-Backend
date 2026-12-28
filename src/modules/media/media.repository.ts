import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  drivers,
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

  /** Licences uploaded for a form that was never sent. */
  async unusedLicenceIds(before: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .leftJoin(drivers, eq(drivers.licenceMediaId, mediaFiles.id))
      .where(
        and(
          eq(mediaFiles.kind, 'driver_licence'),
          lt(mediaFiles.createdAt, before),
          isNull(drivers.id),
        ),
      )
      .orderBy(mediaFiles.createdAt)
      .limit(200);
    return rows.map((row) => row.id);
  }

  /** The lock makes a form sent at this moment wait, or be seen here. */
  async deleteUnusedLicence(
    id: string,
    deleteFile: (row: MediaRow) => Promise<unknown>,
  ) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mediaFiles)
        .where(eq(mediaFiles.id, id))
        .for('update');
      if (!row) return;
      const [used] = await tx
        .select({ id: drivers.id })
        .from(drivers)
        .where(eq(drivers.licenceMediaId, id))
        .limit(1);
      if (used) return;
      await deleteFile(row);
      await tx.delete(mediaFiles).where(eq(mediaFiles.id, id));
    });
  }

  async delete(id: string) {
    await this.db.delete(mediaFiles).where(eq(mediaFiles.id, id));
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
