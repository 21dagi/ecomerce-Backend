import { Module } from '@nestjs/common';
import { CatalogCache } from './catalog.cache.js';
import { CatalogListeners } from './catalog.listeners.js';

/**
 * The shop cache and the listener that clears it. On its own so the worker can
 * load it too: stock the worker frees must show in the shop at once.
 */
@Module({
  providers: [CatalogCache, CatalogListeners],
  exports: [CatalogCache],
})
export class CatalogCacheModule {}
