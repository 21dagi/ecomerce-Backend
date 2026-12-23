import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import {
  argon2Options,
  hashPassword,
} from '../../../common/crypto/password-hash.js';
import { randomToken } from '../../../common/crypto/tokens.js';
import { ENV } from '../../../config/env.js';
import type { Env } from '../../../config/env.schema.js';

/** Argon2id hashing with the cost from the environment. */
@Injectable()
export class PasswordHasher implements OnModuleInit {
  /** A real hash of a random string, verified when the account is unknown so timing stays the same. */
  private dummyHash = '';
  private readonly currentParams: string;

  constructor(@Inject(ENV) private readonly env: Env) {
    const options = argon2Options(env);
    this.currentParams = `$argon2id$v=19$m=${options.memoryCost},t=${options.timeCost},p=${options.parallelism}$`;
  }

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hash(randomToken());
  }

  hash(password: string): Promise<string> {
    return hashPassword(password, this.env);
  }

  /** False for a wrong password or an unreadable hash; never throws. */
  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  }

  /** Spends the same time as a real verify, for unknown or password-less accounts. */
  async verifyDummy(password: string): Promise<void> {
    await this.verify(this.dummyHash, password);
  }

  /** True when the hash was made with other parameters; login then re-hashes. */
  needsRehash(passwordHash: string): boolean {
    return !passwordHash.startsWith(this.currentParams);
  }
}
