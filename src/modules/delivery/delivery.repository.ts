import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { deliveryZones } from '../../database/schema/index.js';

@Injectable()
export class DeliveryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  listActive() {
    return this.db
      .select({
        id: deliveryZones.id,
        name: deliveryZones.name,
        region: deliveryZones.region,
        feeEtb: deliveryZones.feeEtb,
        estimatedDays: deliveryZones.estimatedDays,
        codAllowed: deliveryZones.codAllowed,
        isPickup: deliveryZones.isPickup,
        active: deliveryZones.active,
      })
      .from(deliveryZones)
      .where(eq(deliveryZones.active, true))
      .orderBy(asc(deliveryZones.sortOrder), asc(deliveryZones.name));
  }

  async findActive(id: string) {
    const [row] = await this.db
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.id, id))
      .limit(1);
    return row?.active ? row : null;
  }
}
