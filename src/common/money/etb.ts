/** Normalize ETB amounts to `numeric(12,2)` strings. Never use floats for totals. */
const MONEY = /^-?\d+(\.\d{1,2})?$/;

export function isMoney(value: string): boolean {
  return MONEY.test(value.trim());
}

export function toMoney(value: string | number): string {
  const raw = typeof value === 'number' ? value.toFixed(2) : value.trim();
  if (!MONEY.test(raw)) {
    throw new Error('invalid money');
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, fraction = ''] = unsigned.split('.');
  const cents = `${fraction}00`.slice(0, 2);
  return `${negative ? '-' : ''}${whole}.${cents}`;
}

export function assertEtb(value: string): string {
  return toMoney(value);
}

/** Add two ETB amounts as integer cents. */
export function addMoney(left: string, right: string): string {
  const cents = toCents(left) + toCents(right);
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function toCents(value: string): number {
  const normalized = toMoney(value);
  const negative = normalized.startsWith('-');
  const [whole, fraction] = (negative ? normalized.slice(1) : normalized).split(
    '.',
  );
  const cents = Number(whole) * 100 + Number(fraction);
  return negative ? -cents : cents;
}

export function moneyNumber(value: string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  return Number(value);
}

/** Negative when left is smaller, 0 when equal, positive when left is larger. */
export function compareMoney(left: string, right: string): number {
  return toCents(left) - toCents(right);
}

export function subtractMoney(left: string, right: string): string {
  return addMoney(left, negateMoney(right));
}

export function mulMoney(amount: string, quantity: number): string {
  const cents = toCents(amount) * quantity;
  return fromCents(cents);
}

/** Percent of an ETB amount, rounded to the nearest cent. `percent` is `5.00` for 5%. */
export function percentOf(amount: string, percent: string): string {
  const cents = toCents(amount);
  const rate = Number(toMoney(percent));
  return fromCents(Math.round(cents * (rate / 100)));
}

function negateMoney(value: string): string {
  const normalized = toMoney(value);
  return normalized.startsWith('-') ? normalized.slice(1) : `-${normalized}`;
}

export function fromCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}
