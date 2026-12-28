/**
 * The arithmetic of stock holds, without a database. The full rules are in
 * docs/product/10-stock-holds.md.
 */
/** Time to fill in checkout, used until store settings exist. */
export const DEFAULT_CHECKOUT_HOLD_MINUTES = 15;

export type StockLine = {
  productId: string;
  variantId: string | null;
  quantity: number;
};

export type HeldLine = StockLine & { id: string; expiresAt: Date | null };

export type HoldPlan<W extends StockLine, H extends HeldLine> = {
  /** Lines that need more units than the customer holds. */
  take: { line: W; held: H | null; quantity: number }[];
  /** Holds that are larger than needed, or not needed at all. */
  giveBack: { held: H; quantity: number }[];
};

export function stockKey(line: Omit<StockLine, 'quantity'>): string {
  return `${line.productId}:${line.variantId ?? ''}`;
}

/** Everyone locks and reserves in this order, so two buyers cannot deadlock. */
export function inLockOrder<T extends Omit<StockLine, 'quantity'>>(
  lines: T[],
): T[] {
  return [...lines].sort((left, right) =>
    stockKey(left) < stockKey(right) ? -1 : 1,
  );
}

/** What must change so the customer holds exactly what they want. */
export function planHold<W extends StockLine, H extends HeldLine>(
  wanted: W[],
  held: H[],
): HoldPlan<W, H> {
  const heldByKey = new Map(held.map((row) => [stockKey(row), row]));
  const plan: HoldPlan<W, H> = { take: [], giveBack: [] };
  for (const line of inLockOrder(wanted)) {
    const row = heldByKey.get(stockKey(line)) ?? null;
    heldByKey.delete(stockKey(line));
    const missing = line.quantity - (row?.quantity ?? 0);
    if (missing > 0) plan.take.push({ line, held: row, quantity: missing });
    if (row && missing < 0) {
      plan.giveBack.push({ held: row, quantity: -missing });
    }
  }
  for (const row of inLockOrder([...heldByKey.values()])) {
    plan.giveBack.push({ held: row, quantity: row.quantity });
  }
  return plan;
}

export function isExpired(hold: { expiresAt: Date | null }, now: Date) {
  return hold.expiresAt !== null && hold.expiresAt.getTime() <= now.getTime();
}

/**
 * A running hold keeps its deadline. Reloading checkout or adding an item must
 * not restart the clock, or a customer could keep the stock for ever.
 */
export function holdDeadline(
  held: { expiresAt: Date | null }[],
  minutes: number,
  now: Date,
): Date {
  const running = held.flatMap((row) =>
    row.expiresAt && !isExpired(row, now) ? [row.expiresAt.getTime()] : [],
  );
  return new Date(
    running.length > 0
      ? Math.min(...running)
      : now.getTime() + minutes * 60_000,
  );
}

export function secondsLeft(expiresAt: Date, now = new Date()): number {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
}
