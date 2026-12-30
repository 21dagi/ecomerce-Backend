import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { deliveryZones } from '../../database/schema/index.js';

@Injectable()
export class DeliveryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Where customers can collect. Areas are only kept for old orders. */
  listActive() {
    return this.db
      .select({
        id: deliveryZones.id,
        name: deliveryZones.name,
        region: deliveryZones.region,
        estimatedDays: deliveryZones.estimatedDays,
        codAllowed: deliveryZones.codAllowed,
        active: deliveryZones.active,
      })
      .from(deliveryZones)
      .where(
        and(eq(deliveryZones.active, true), eq(deliveryZones.isPickup, true)),
      )
      .orderBy(asc(deliveryZones.sortOrder), asc(deliveryZones.name));
  }

  async findCollectionPoint(id: string) {
    const [row] = await this.db
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.id, id))
      .limit(1);
    return row?.active && row.isPickup ? row : null;
  }
}
