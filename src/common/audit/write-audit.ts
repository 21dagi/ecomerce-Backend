import type { Transaction } from '../../database/database.client.js';
import { auditLogs } from '../../database/schema/index.js';

export async function writeAudit(
  tx: Transaction,
  input: {
    staffUserId: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    ip: string | null;
  },
): Promise<void> {
  await tx.insert(auditLogs).values({
    staffUserId: input.staffUserId,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
    ip: input.ip,
  });
}
