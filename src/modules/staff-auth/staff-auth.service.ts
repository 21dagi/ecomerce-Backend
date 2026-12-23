import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { ClientInfo } from '../../common/http/client-info.js';
import { LoginEventsRepository } from '../identity/login-protection/login-events.repository.js';
import {
  LoginThrottle,
  tooManyAttempts,
} from '../identity/login-protection/login-throttle.service.js';
import { RolePermissionsService } from '../identity/access/role-permissions.service.js';
import { PasswordHasher } from '../identity/password/password-hasher.service.js';
import { SessionService } from '../identity/session/session.service.js';
import type { NewSession } from '../identity/session/session.types.js';
import type { StaffLoginBody } from './dto/staff-login.body.js';
import { StaffRepository, type StaffProfile } from './staff.repository.js';

export interface StaffSignedIn {
  profile: StaffProfile;
  session: NewSession;
}

@Injectable()
export class StaffAuthService {
  constructor(
    private readonly staff: StaffRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly throttle: LoginThrottle,
    private readonly loginEvents: LoginEventsRepository,
    private readonly rolePermissions: RolePermissionsService,
  ) {}

  /**
   * Wrong email, wrong password and a disabled account all get the same
   * `401 INVALID_CREDENTIALS`, so the answer reveals nothing. Whether an
   * account is disabled is checked only after a correct password.
   */
  async login(
    body: StaffLoginBody,
    client: ClientInfo,
  ): Promise<StaffSignedIn> {
    const event = {
      userKind: 'staff',
      email: body.email,
      provider: 'password',
      client,
    } as const;
    if (await this.throttle.isLocked('staff', body.email)) {
      await this.loginEvents.record({
        ...event,
        userId: null,
        result: 'locked',
      });
      throw tooManyAttempts();
    }

    const account = await this.staff.findCredentialsByEmail(body.email);
    let valid = false;
    if (account) {
      valid = await this.hasher.verify(account.passwordHash, body.password);
    } else {
      await this.hasher.verifyDummy(body.password);
    }
    if (!account || !valid) {
      await this.loginEvents.record({
        ...event,
        userId: account?.id ?? null,
        result: 'failed',
      });
      await this.throttle.recordFailure('staff', body.email);
      throw invalidCredentials();
    }
    if (!account.isActive) {
      await this.loginEvents.record({
        ...event,
        userId: account.id,
        result: 'disabled',
      });
      throw invalidCredentials();
    }

    const rehash = this.hasher.needsRehash(account.passwordHash)
      ? await this.hasher.hash(body.password)
      : null;
    const profile = await this.staff.markLoggedIn(account.id, rehash);
    await this.throttle.reset('staff', body.email);
    const session = await this.sessions.create('staff', account.id, client);
    await this.loginEvents.record({
      ...event,
      userId: account.id,
      result: 'success',
    });
    return { profile, session };
  }

  /** Sorted permission codes of a role. */
  async permissionsOf(role: StaffProfile['role']): Promise<string[]> {
    return [...(await this.rolePermissions.forRole(role))].sort();
  }

  logout(cookieValue: string | undefined): Promise<void> {
    return this.sessions.destroy(cookieValue);
  }

  async me(staffId: string): Promise<StaffProfile> {
    const profile = await this.staff.findProfile(staffId);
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

function invalidCredentials(): AppError {
  return new AppError(
    ErrorCode.INVALID_CREDENTIALS,
    HttpStatus.UNAUTHORIZED,
    'Incorrect email or password.',
  );
}
