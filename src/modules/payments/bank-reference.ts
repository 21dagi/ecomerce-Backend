/**
 * How a transaction code of each bank looks. The banks publish no list, so
 * these come from real receipts and from the open-source receipt checkers
 * `Vixen878/verifier-api` and `1RB/cheki`. It only catches typing mistakes:
 * staff still check that the money arrived.
 */
export interface ReferenceRule {
  /** Tested without regard to capitals. */
  pattern: string;
  example: string;
}

const RULES: Readonly<Record<string, ReferenceRule>> = {
  // The older code, or the longer Receipt ID on newer CBE receipts.
  cbe: {
    pattern: '^(FT(?=.*\\d)[A-Z0-9]{10}|(?!FT)(?=.*\\d)[A-Z0-9-]{15,40})$',
    example: 'FT25211G11JQ',
  },
  abyssinia: {
    pattern: '^FT(?=.*\\d)[A-Z0-9]{10}$',
    example: 'FT25211G11JQ',
  },
  amhara: { pattern: '^FT\\d{5}[A-Z0-9]{5}$', example: 'FT25211G11JQ' },
  dashen: { pattern: '^(?=.*\\d)[A-Z0-9]{16}$', example: '123ABCD241230001' },
};

/** Banks without a known format. */
const ANY_BANK: ReferenceRule = {
  pattern: '^(?=.*\\d)[A-Z0-9/]{6,40}$',
  example: '',
};

export function referenceRule(bankCode: string): ReferenceRule {
  return RULES[bankCode] ?? ANY_BANK;
}

/**
 * One spelling per code, so the same transfer is recognised when it is sent
 * twice. Null: it cannot be a code of this bank.
 */
export function normalizeReference(
  bankCode: string,
  typed: string,
): string | null {
  const spaceless = typed.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
  const compact = spaceless.replace(/[-\u2010-\u2015\u2212]/g, '');
  const rule = new RegExp(referenceRule(bankCode).pattern, 'i');
  // A CBE Receipt ID can hold dashes, and its small letters count.
  if (bankCode === 'cbe' && !/^FT/i.test(compact)) {
    return rule.test(spaceless) ? spaceless : null;
  }
  return rule.test(compact) ? compact.toUpperCase() : null;
}
