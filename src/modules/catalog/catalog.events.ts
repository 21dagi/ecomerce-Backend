/** In-process catalog events. Listeners invalidate Redis; they never write catalog rows. */
export const CATALOG_CHANGED = 'catalog.changed';

export type CatalogEntity = 'brand' | 'category' | 'attribute' | 'product';

export interface CatalogChangedEvent {
  entity: CatalogEntity;
  id: string;
  action: 'created' | 'updated' | 'deleted' | 'bound';
}
