import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { describeError } from '../../common/errors/describe-error.js';
import { CatalogCache } from './catalog.cache.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';

/** Side effects after a catalog write. Failures stay here; the write already committed. */
@Injectable()
export class CatalogListeners {
  private readonly logger = new Logger(CatalogListeners.name);

  constructor(private readonly cache: CatalogCache) {}

  @OnEvent(CATALOG_CHANGED, { async: true })
  async onCatalogChanged(event: CatalogChangedEvent): Promise<void> {
    try {
      await this.cache.invalidate();
    } catch (error) {
      this.logger.warn(
        `catalog.changed ${event.entity} ${event.id}: ${describeError(error)}`,
      );
    }
  }
}
