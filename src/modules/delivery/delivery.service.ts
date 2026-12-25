import { Injectable } from '@nestjs/common';
import { toMoney } from '../../common/money/etb.js';
import { DeliveryCache } from './delivery.cache.js';
import { DeliveryRepository } from './delivery.repository.js';

@Injectable()
export class DeliveryService {
  constructor(
    private readonly zones: DeliveryRepository,
    private readonly cache: DeliveryCache,
  ) {}

  async listPublic() {
    const cached = await this.cache.getActive<{
      items: Awaited<ReturnType<DeliveryRepository['listActive']>>;
    }>();
    if (cached) return cached;
    const items = (await this.zones.listActive()).map((zone) => ({
      ...zone,
      feeEtb: toMoney(zone.feeEtb),
    }));
    const payload = { items };
    await this.cache.setActive(payload);
    return payload;
  }
}
