import { Module } from '@nestjs/common';
import { AccessGuard } from './access/access.guard.js';
import { RolePermissionsService } from './access/role-permissions.service.js';
import { StaffPrincipalRepository } from './access/staff-principal.repository.js';
import { LoginEventsRepository } from './login-protection/login-events.repository.js';
import { LoginThrottle } from './login-protection/login-throttle.service.js';
import { PasswordHasher } from './password/password-hasher.service.js';
import { SessionCookie } from './session/session-cookie.js';
import { SessionCache } from './session/session.cache.js';
import { SessionRepository } from './session/session.repository.js';
import { SessionService } from './session/session.service.js';

/**
 * Shared identity building blocks: sessions, cookies, password hashing, login
 * protection and access control. `AccessGuard` is registered globally in
 * `AppModule`, after the origin check and the rate limiter.
 */
@Module({
  providers: [
    SessionRepository,
    SessionCache,
    SessionService,
    SessionCookie,
    PasswordHasher,
    LoginThrottle,
    LoginEventsRepository,
    StaffPrincipalRepository,
    RolePermissionsService,
    AccessGuard,
  ],
  exports: [
    SessionService,
    SessionCookie,
    PasswordHasher,
    LoginThrottle,
    LoginEventsRepository,
    StaffPrincipalRepository,
    RolePermissionsService,
    AccessGuard,
  ],
})
export class IdentityModule {}
