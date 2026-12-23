import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../../common/errors/app-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { SessionCookie } from '../session/session-cookie.js';
import { SessionService } from '../session/session.service.js';
import type { LoadedSession, UserKind } from '../session/session.types.js';
import { ACCESS_POLICY } from './access.decorators.js';
import type { AccessPolicy, AuthenticatedRequest } from './access.types.js';
import { RolePermissionsService } from './role-permissions.service.js';
import { StaffPrincipalRepository } from './staff-principal.repository.js';

/**
 * Global and fail-closed: every route must declare `@Public()`,
 * `@CustomerAuth()` or `@StaffAuth(...)`. Customer and staff sessions use
 * different cookies and session kinds, so neither can stand in for the other.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
    private readonly staff: StaffPrincipalRepository,
    private readonly rolePermissions: RolePermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(
      ACCESS_POLICY,
      [context.getHandler(), context.getClass()],
    );
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<NodeResponse>();

    if (!policy) {
      this.logger.error(
        `No access policy on ${context.getClass().name}.${context.getHandler().name}; refusing ${request.method} ${request.url}`,
      );
      throw new AppError(
        ErrorCode.ACCESS_POLICY_MISSING,
        HttpStatus.FORBIDDEN,
        'This route has no access policy.',
      );
    }
    if (policy.kind === 'public') return true;

    const session = await this.loadSession(policy.kind, request, response);

    if (policy.kind === 'customer') {
      request.principal = {
        kind: 'customer',
        customerId: session.record.userId,
        session: session.record,
      };
      return true;
    }

    const staff = await this.staff.findById(session.record.userId);
    if (!staff?.isActive) {
      await this.sessions.revokeAllForUser('staff', session.record.userId);
      this.cookies.clear(response, 'staff');
      throw staff
        ? new AppError(
            ErrorCode.STAFF_DISABLED,
            HttpStatus.UNAUTHORIZED,
            'This staff account is disabled.',
          )
        : authRequired();
    }

    const granted = await this.rolePermissions.forRole(staff.role);
    if (!policy.permissions.every((code) => granted.has(code))) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You do not have permission to do this.',
      );
    }
    request.principal = {
      kind: 'staff',
      staffId: staff.id,
      role: staff.role,
      permissions: granted,
      session: session.record,
    };
    return true;
  }

  private async loadSession(
    kind: UserKind,
    request: AuthenticatedRequest,
    response: NodeResponse,
  ): Promise<LoadedSession> {
    const cookieValue = this.cookies.read(request, kind);
    const session = await this.sessions.load(kind, cookieValue);
    if (!session) {
      if (cookieValue !== undefined) this.cookies.clear(response, kind);
      throw authRequired();
    }
    if (session.extended && cookieValue) {
      this.cookies.set(
        response,
        kind,
        cookieValue,
        this.sessions.cookieMaxAgeSeconds(session.record.expiresAt),
      );
    }
    return session;
  }
}

function authRequired(): AppError {
  return new AppError(
    ErrorCode.AUTH_REQUIRED,
    HttpStatus.UNAUTHORIZED,
    'Sign in to continue.',
  );
}
