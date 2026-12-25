import type { Transaction } from '../../database/database.client.js';
import { auditLogs, outboxEvents } from '../../database/schema/index.js';
import type { CatalogChangedEvent } from './catalog.events.js';

export interface CatalogWriteMeta {
  staffUserId: string;
  ip: string | null;
}

/** Audit row and outbox event, in the same transaction as the catalog write. */
export async function recordCatalogWrite(
  tx: Transaction,
  meta: CatalogWriteMeta,
  change: CatalogChangedEvent,
  snapshot: {
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  },
): Promise<void> {
  await tx.insert(auditLogs).values({
    staffUserId: meta.staffUserId,
    action: `catalog.${change.entity}.${change.action}`,
    entity: change.entity,
    entityId: change.id,
    before: snapshot.before ?? null,
    after: snapshot.after ?? null,
    ip: meta.ip,
  });
  await tx.insert(outboxEvents).values({
    topic: 'catalog.changed',
    payload: { ...change },
  });
}
