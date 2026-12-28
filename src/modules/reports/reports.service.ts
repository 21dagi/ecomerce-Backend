import { Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { orderEvents, orders } from '../../database/schema/index.js';

@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async activity(q?: string) {
    const rows = await this.db
      .select({
        event: orderEvents,
        orderNumber: orders.orderNumber,
        customerName: orders.customerName,
        phone: orders.phone,
      })
      .from(orderEvents)
      .innerJoin(orders, eq(orders.id, orderEvents.orderId))
      .orderBy(desc(orderEvents.createdAt))
      .limit(500);
    const needle = q?.trim().toLowerCase();
    const items = rows
      .map((row) => ({
        id: row.event.id,
        type: row.event.type,
        detail: row.event.detail ?? '',
        at: row.event.createdAt.toISOString(),
        private: row.event.isPrivate,
        orderNumber: row.orderNumber,
        customerName: row.customerName,
        phone: row.phone,
      }))
      .filter((row) => {
        if (!needle) return true;
        return (
          row.orderNumber.toLowerCase().includes(needle) ||
          row.customerName.toLowerCase().includes(needle) ||
          row.phone.toLowerCase().includes(needle) ||
          row.type.includes(needle)
        );
      });
    return { items };
  }
}
