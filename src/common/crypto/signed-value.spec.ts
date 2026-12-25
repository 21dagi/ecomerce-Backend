import { describe, expect, it } from 'vitest';
import { signValue, unsignValue } from './signed-value.js';

describe('signed-value', () => {
  const currentSecret = 'current-secret-at-least-32-chars-long-001';
  const previousSecret = 'previous-secret-at-least-32-chars-long-002';

  it('signs and verifies a value with the current secret', () => {
    const signed = signValue('token-abc', currentSecret);
    expect(unsignValue(signed, [currentSecret])).toBe('token-abc');
  });

  it('verifies a value signed with a previous secret during rotation', () => {
    const signedWithOld = signValue('token-rotated', previousSecret);
    expect(unsignValue(signedWithOld, [currentSecret, previousSecret])).toBe(
      'token-rotated',
    );
  });

  it('rejects tampered values or tampered signatures', () => {
    const signed = signValue('token-abc', currentSecret);
    const [val, sig] = signed.split('.');
    expect(unsignValue(`tampered.${sig}`, [currentSecret])).toBeNull();
    expect(
      unsignValue(`${val}.${sig!.slice(0, -1)}x`, [currentSecret]),
    ).toBeNull();
  });

  it('rejects malformed or garbage strings', () => {
    expect(unsignValue('', [currentSecret])).toBeNull();
    expect(unsignValue('no-dot', [currentSecret])).toBeNull();
    expect(unsignValue('.leading-dot', [currentSecret])).toBeNull();
    expect(unsignValue('trailing-dot.', [currentSecret])).toBeNull();
    expect(
      unsignValue('token.sig', ['wrong-secret-012345678901234567890123']),
    ).toBeNull();
  });
});
