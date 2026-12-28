import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { notifications } from '../../database/schema/index.js';

@Injectable()
export class NotificationsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listStaff(staffId: string) {
    const rows = await this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.audience, 'staff'),
          or(isNull(notifications.userId), eq(notifications.userId, staffId)),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(40);
    return { items: rows.map(mapNotification) };
  }

  async listCustomer(customerId: string) {
    const rows = await this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.audience, 'customer'),
          eq(notifications.userId, customerId),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(40);
    return { items: rows.map(mapNotification) };
  }

  async markStaffRead(staffId: string, id: string) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.audience, 'staff'),
          or(isNull(notifications.userId), eq(notifications.userId, staffId)),
        ),
      );
    return this.listStaff(staffId);
  }

  async markCustomerRead(customerId: string, id: string) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.audience, 'customer'),
          eq(notifications.userId, customerId),
        ),
      );
    return this.listCustomer(customerId);
  }

  async notifyStaff(input: {
    kind: 'order' | 'payment' | 'stock' | 'match' | 'system' | 'driver';
    title: string;
    body?: string;
    href?: string;
    entity?: string;
    entityId?: string;
  }) {
    await this.db.insert(notifications).values({
      audience: 'staff',
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      href: input.href ?? null,
      entity: input.entity ?? null,
      entityId: input.entityId ?? null,
    });
  }

  async notifyCustomer(
    customerId: string,
    input: {
      kind: 'order' | 'payment' | 'stock' | 'match' | 'system' | 'driver';
      title: string;
      body?: string;
      href?: string;
      entity?: string;
      entityId?: string;
    },
  ) {
    await this.db.insert(notifications).values({
      audience: 'customer',
      userId: customerId,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      href: input.href ?? null,
      entity: input.entity ?? null,
      entityId: input.entityId ?? null,
    });
  }
}

function mapNotification(row: typeof notifications.$inferSelect) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body ?? '',
    href: row.href ?? '',
    read: Boolean(row.readAt),
    createdAt: row.createdAt.toISOString(),
  };
}
