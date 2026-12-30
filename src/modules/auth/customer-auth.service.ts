import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { ClientInfo } from '../../common/http/client-info.js';
import { LoginEventsRepository } from '../identity/login-protection/login-events.repository.js';
import {
  LoginThrottle,
  tooManyAttempts,
} from '../identity/login-protection/login-throttle.service.js';
import { PasswordHasher } from '../identity/password/password-hasher.service.js';
import { SessionService } from '../identity/session/session.service.js';
import type { NewSession } from '../identity/session/session.types.js';
import type { CustomerProfile } from './customer-profile.mapper.js';
import { CustomerRepository } from './customer.repository.js';
import type { LoginBody } from './dto/login.body.js';
import type { RegisterBody } from './dto/register.body.js';
import type { UpdateProfileBody } from './dto/update-profile.body.js';
import { GoogleIdTokenVerifier } from './google-id-token.verifier.js';

export interface SignedIn {
  profile: CustomerProfile;
  session: NewSession;
}

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly customers: CustomerRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly throttle: LoginThrottle,
    private readonly loginEvents: LoginEventsRepository,
    private readonly google: GoogleIdTokenVerifier,
  ) {}

  async register(body: RegisterBody, client: ClientInfo): Promise<SignedIn> {
    if (await this.customers.findCredentialsByEmail(body.email)) {
      throw emailInUse();
    }
    const passwordHash = await this.hasher.hash(body.password);
    let profile: CustomerProfile;
    try {
      profile = await this.customers.createWithPassword({
        fullName: body.fullName,
        email: body.email,
        passwordHash,
      });
    } catch (error) {
      // Two sign-ups with one email at the same moment.
      if (isUniqueViolation(error, 'customers_email_key')) throw emailInUse();
      throw error;
    }
    const session = await this.sessions.create('customer', profile.id, client);
    await this.loginEvents.record({
      userKind: 'customer',
      userId: profile.id,
      email: body.email,
      provider: 'password',
      result: 'success',
      client,
    });
    return { profile, session };
  }

  async login(body: LoginBody, client: ClientInfo): Promise<SignedIn> {
    const event = {
      userKind: 'customer',
      email: body.email,
      provider: 'password',
      client,
    } as const;
    if (await this.throttle.isLocked('customer', body.email)) {
      await this.loginEvents.record({
        ...event,
        userId: null,
        result: 'locked',
      });
      throw tooManyAttempts();
    }

    const account = await this.customers.findCredentialsByEmail(body.email);
    let valid = false;
    if (account?.passwordHash) {
      valid = await this.hasher.verify(account.passwordHash, body.password);
    } else {
      // Unknown email or Google-only account: same time and answer as a wrong password.
      await this.hasher.verifyDummy(body.password);
    }
    if (!account?.passwordHash || !valid) {
      await this.loginEvents.record({
        ...event,
        userId: account?.id ?? null,
        result: 'failed',
      });
      await this.throttle.recordFailure('customer', body.email);
      throw invalidCredentials();
    }

    if (this.hasher.needsRehash(account.passwordHash)) {
      await this.customers.updatePasswordHash(
        account.id,
        await this.hasher.hash(body.password),
      );
    }
    await this.throttle.reset('customer', body.email);
    const session = await this.sessions.create('customer', account.id, client);
    await this.loginEvents.record({
      ...event,
      userId: account.id,
      result: 'success',
    });
    return { profile: await this.requireProfile(account.id), session };
  }

  async loginWithGoogle(code: string, client: ClientInfo): Promise<SignedIn> {
    const identity = await this.google.verifyCode(code);
    const result = await this.linkGoogle(identity);
    const event = {
      userKind: 'customer',
      email: identity.email,
      provider: 'google',
      client,
    } as const;
    if ('conflict' in result) {
      await this.loginEvents.record({
        ...event,
        userId: null,
        result: 'failed',
      });
      throw new AppError(
        ErrorCode.OAUTH_ACCOUNT_CONFLICT,
        HttpStatus.CONFLICT,
        'This email is already linked to a different Google account.',
      );
    }
    const session = await this.sessions.create(
      'customer',
      result.customerId,
      client,
    );
    await this.loginEvents.record({
      ...event,
      userId: result.customerId,
      result: 'success',
    });
    return { profile: await this.requireProfile(result.customerId), session };
  }

  logout(cookieValue: string | undefined): Promise<void> {
    return this.sessions.destroy(cookieValue);
  }

  async me(customerId: string): Promise<CustomerProfile> {
    return this.requireProfile(customerId);
  }

  async updateProfile(
    customerId: string,
    body: UpdateProfileBody,
  ): Promise<CustomerProfile> {
    try {
      await this.customers.updateProfile(customerId, body);
    } catch (error) {
      if (!isUniqueViolation(error, 'customers_phone_key')) throw error;
      throw new AppError(
        ErrorCode.PHONE_IN_USE,
        HttpStatus.CONFLICT,
        'Another account already uses this phone number.',
      );
    }
    return this.requireProfile(customerId);
  }

  /** A first sign-in racing itself loses the unique insert; the retry then finds the link. */
  private async linkGoogle(
    identity: Parameters<CustomerRepository['linkGoogleIdentity']>[0],
  ) {
    try {
      return await this.customers.linkGoogleIdentity(identity);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return this.customers.linkGoogleIdentity(identity);
    }
  }

  private async requireProfile(customerId: string): Promise<CustomerProfile> {
    const profile = await this.customers.findProfile(customerId);
    if (!profile) {
      throw new AppError(
        ErrorCode.AUTH_REQUIRED,
        HttpStatus.UNAUTHORIZED,
        'Sign in to continue.',
      );
    }
    return profile;
  }
}

function emailInUse(): AppError {
  return new AppError(
    ErrorCode.EMAIL_IN_USE,
    HttpStatus.CONFLICT,
    'An account with this email already exists.',
  );
}

function invalidCredentials(): AppError {
  return new AppError(
    ErrorCode.INVALID_CREDENTIALS,
    HttpStatus.UNAUTHORIZED,
    'Incorrect email or password.',
  );
}
