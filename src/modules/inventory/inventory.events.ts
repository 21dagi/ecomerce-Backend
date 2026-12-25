/** Fired after a stock write. Listeners never change on-hand quantity. */
export const STOCK_LOW = 'stock.low';
export const STOCK_CHANGED = 'stock.changed';

export interface StockChangedEvent {
  productId: string;
  variantId: string | null;
  quantityAfter: number;
  lowStockAt: number;
}
