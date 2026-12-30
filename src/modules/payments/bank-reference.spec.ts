import { describe, expect, it } from 'vitest';
import { normalizeReference, referenceRule } from './bank-reference.js';

describe('normalizeReference', () => {
  it.each([
    ['cbe', ' ft25 211g-11jq ', 'FT25211G11JQ'],
    ['cbe', 'fHCx81kQz-9mP2sLw7T', 'fHCx81kQz-9mP2sLw7T'],
    ['abyssinia', 'ft25211g11jq', 'FT25211G11JQ'],
    ['amhara', 'FT25211G11JQ', 'FT25211G11JQ'],
    ['dashen', '123abcd241230001', '123ABCD241230001'],
    ['awash', 'e41ae0d86ffa', 'E41AE0D86FFA'],
  ])('writes a %s code in one way', (bank, typed, code) => {
    expect(normalizeReference(bank, typed)).toBe(code);
  });

  it.each([
    ['cbe', 'FT25211G11J'],
    // The code with the account digits behind it.
    ['cbe', 'FT25211G11JQ21827223'],
    ['cbe', '1000123456789'],
    ['abyssinia', '25211G11JQFT'],
    ['amhara', 'FT2521XG11JQ'],
    ['dashen', '123ABCD24123000'],
    ['awash', '12345'],
    ['awash', 'I paid it'],
    ['zemen', 'transferred'],
  ])('refuses a wrong %s code: %s', (bank, typed) => {
    expect(normalizeReference(bank, typed)).toBeNull();
  });

  it('gives examples that pass their own rule', () => {
    for (const bank of ['cbe', 'abyssinia', 'amhara', 'dashen']) {
      expect(
        normalizeReference(bank, referenceRule(bank).example),
      ).not.toBeNull();
    }
  });
});
