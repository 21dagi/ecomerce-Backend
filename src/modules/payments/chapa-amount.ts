import { toMoney } from '../../common/money/etb.js';

/** Chapa may send `100`, `100.5`, `100.50`, or a number. */
export function chapaAmount(
  value: string | number | null | undefined,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value.toFixed(2) : null;
  }
  const raw = value.trim();
  try {
    return toMoney(raw);
  } catch {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : null;
  }
}
