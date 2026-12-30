import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, notExists, type SQL } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  customerFeedback,
  drivers,
  mediaFiles,
  refundPhotos,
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

  /** Private files uploaded for a form that was never sent. */
  async unusedUploadIds(before: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .where(
        and(
          inArray(mediaFiles.kind, ['driver_licence', 'feedback', 'refund']),
          lt(mediaFiles.createdAt, before),
          ...this.unused(),
        ),
      )
      .orderBy(mediaFiles.createdAt)
      .limit(200);
    return rows.map((row) => row.id);
  }

  /** The lock makes a form sent at this moment wait, or be seen here. */
  async deleteUnusedUpload(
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
      // A second look, now that the row is locked.
      const [unused] = await tx
        .select({ id: mediaFiles.id })
        .from(mediaFiles)
        .where(and(eq(mediaFiles.id, id), ...this.unused()));
      if (!unused) return;
      await deleteFile(row);
      await tx.delete(mediaFiles).where(eq(mediaFiles.id, id));
    });
  }

  private unused(): SQL[] {
    return [
      notExists(
        this.db
          .select({ id: drivers.id })
          .from(drivers)
          .where(eq(drivers.licenceMediaId, mediaFiles.id)),
      ),
      notExists(
        this.db
          .select({ id: customerFeedback.id })
          .from(customerFeedback)
          .where(eq(customerFeedback.photoMediaId, mediaFiles.id)),
      ),
      notExists(
        this.db
          .select({ id: refundPhotos.id })
          .from(refundPhotos)
          .where(eq(refundPhotos.mediaId, mediaFiles.id)),
      ),
    ];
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
