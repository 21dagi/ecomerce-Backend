import { hash, type Options } from '@node-rs/argon2';
import type { PasswordHashEnv } from '../../config/env.schema.js';

/**
 * Argon2id options from the environment. The library's default algorithm is
 * Argon2id; it is not named here because `Algorithm` is a `const enum`, which
 * isolated-module builds cannot read.
 */
export function argon2Options(env: PasswordHashEnv): Options {
  return {
    memoryCost: env.ARGON2_MEMORY_KIB,
    timeCost: env.ARGON2_TIME_COST,
    parallelism: env.ARGON2_PARALLELISM,
  };
}

/** Hashes a password into a PHC string (`$argon2id$v=19$m=…,t=…,p=…$…`). */
export function hashPassword(
  password: string,
  env: PasswordHashEnv,
): Promise<string> {
  return hash(password, argon2Options(env));
}
