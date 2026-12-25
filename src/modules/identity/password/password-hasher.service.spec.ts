import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/env.schema.js';
import { PasswordHasher } from './password-hasher.service.js';

function makeHasher(overrides: Partial<Env> = {}): PasswordHasher {
  const env = {
    ARGON2_MEMORY_KIB: 7_168,
    ARGON2_TIME_COST: 1,
    ARGON2_PARALLELISM: 1,
    ...overrides,
  } as Env;
  return new PasswordHasher(env);
}

describe('PasswordHasher', () => {
  it('hashes and verifies a password, rejecting wrong passwords and garbage', async () => {
    const hasher = makeHasher();
    const hash = await hasher.hash('correct-horse-battery-staple');

    expect(await hasher.verify(hash, 'correct-horse-battery-staple')).toBe(
      true,
    );
    expect(await hasher.verify(hash, 'wrong-password')).toBe(false);
    expect(await hasher.verify('not-a-phc-hash', 'anything')).toBe(false);
  });

  it('detects when a hash needs rehashing due to changed Argon2id parameters', async () => {
    const oldHasher = makeHasher({
      ARGON2_MEMORY_KIB: 7_168,
      ARGON2_TIME_COST: 1,
    });
    const newHasher = makeHasher({
      ARGON2_MEMORY_KIB: 19_456,
      ARGON2_TIME_COST: 2,
    });

    const hash = await oldHasher.hash('password-12345');
    expect(oldHasher.needsRehash(hash)).toBe(false);
    expect(newHasher.needsRehash(hash)).toBe(true);
  });

  it('initializes dummy hash on module init and verifies it safely', async () => {
    const hasher = makeHasher();
    await hasher.onModuleInit();
    await expect(hasher.verifyDummy('some-password')).resolves.toBeUndefined();
  });
});
