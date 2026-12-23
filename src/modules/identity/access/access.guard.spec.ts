import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../common/errors/app-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { SessionCookie } from '../session/session-cookie.js';
import type { SessionService } from '../session/session.service.js';
import type { LoadedSession } from '../session/session.types.js';
import { AccessGuard } from './access.guard.js';
import type { AccessPolicy, AuthenticatedRequest } from './access.types.js';
import type { RolePermissionsService } from './role-permissions.service.js';
import type { StaffPrincipalRepository } from './staff-principal.repository.js';

function createContext(request: Partial<AuthenticatedRequest> = {}) {
  const req = {
    method: 'GET',
    url: '/test',
    headers: {},
    ...request,
  } as AuthenticatedRequest;
  const res = {};
  return {
    request: req,
    response: res,
    context: {
      getType: () => 'http',
      getHandler: () => function handler() {},
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as unknown as ExecutionContext,
  };
}

function makeGuard(policy: AccessPolicy | undefined) {
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(policy),
  } as unknown as Reflector;
  const sessions = {
    load: vi.fn(),
    revokeAllForUser: vi.fn(),
    cookieMaxAgeSeconds: vi.fn().mockReturnValue(3600),
  } as unknown as SessionService;
  const cookies = {
    read: vi.fn(),
    set: vi.fn(),
    clear: vi.fn(),
  } as unknown as SessionCookie;
  const staffRepo = {
    findById: vi.fn(),
  } as unknown as StaffPrincipalRepository;
  const rolePermissions = {
    forRole: vi.fn(),
  } as unknown as RolePermissionsService;

  const guard = new AccessGuard(
    reflector,
    sessions,
    cookies,
    staffRepo,
    rolePermissions,
  );
  return { guard, sessions, cookies, staffRepo, rolePermissions };
}

describe('AccessGuard', () => {
  it('fails closed with 403 ACCESS_POLICY_MISSING when no policy is set', async () => {
    const { guard } = makeGuard(undefined);
    const { context } = createContext();

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: ErrorCode.ACCESS_POLICY_MISSING,
      status: 403,
    });
  });

  it('allows @Public() routes without reading cookies', async () => {
    const { guard, cookies } = makeGuard({ kind: 'public' });
    const { context } = createContext();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(cookies.read).not.toHaveBeenCalled();
  });

  it('rejects @CustomerAuth() without a valid session and clears stale cookie', async () => {
    const { guard, cookies, sessions } = makeGuard({ kind: 'customer' });
    vi.mocked(cookies.read).mockReturnValue('stale.sig');
    vi.mocked(sessions.load).mockResolvedValue(null);
    const { context, response } = createContext();

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: ErrorCode.AUTH_REQUIRED,
      status: 401,
    });
    expect(cookies.clear).toHaveBeenCalledWith(response, 'customer');
  });

  it('attaches customer principal and refreshes cookie when session extended', async () => {
    const { guard, cookies, sessions } = makeGuard({ kind: 'customer' });
    const loaded: LoadedSession = {
      record: {
        id: 'sess-1',
        tokenHash: 'hash',
        userKind: 'customer',
        userId: 'cust-1',
        expiresAt: Date.now() + 100_000,
        absoluteExpiresAt: null,
        lastExtendedAt: Date.now(),
      },
      extended: true,
    };
    vi.mocked(cookies.read).mockReturnValue('raw.sig');
    vi.mocked(sessions.load).mockResolvedValue(loaded);
    const { context, request, response } = createContext();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.principal).toMatchObject({
      kind: 'customer',
      customerId: 'cust-1',
    });
    expect(cookies.set).toHaveBeenCalledWith(
      response,
      'customer',
      'raw.sig',
      3600,
    );
  });

  it('revokes sessions and rejects inactive staff with 401 STAFF_DISABLED', async () => {
    const { guard, cookies, sessions, staffRepo } = makeGuard({
      kind: 'staff',
      permissions: [],
    });
    vi.mocked(cookies.read).mockReturnValue('staff.sig');
    vi.mocked(sessions.load).mockResolvedValue({
      record: {
        id: 'sess-2',
        tokenHash: 'hash',
        userKind: 'staff',
        userId: 'staff-1',
        expiresAt: Date.now() + 100_000,
        absoluteExpiresAt: Date.now() + 200_000,
        lastExtendedAt: Date.now(),
      },
      extended: false,
    });
    vi.mocked(staffRepo.findById).mockResolvedValue({
      id: 'staff-1',
      role: 'CATALOG',
      isActive: false,
    });
    const { context, response } = createContext();

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: ErrorCode.STAFF_DISABLED,
      status: 401,
    });
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith('staff', 'staff-1');
    expect(cookies.clear).toHaveBeenCalledWith(response, 'staff');
  });

  it('rejects staff missing required permission with 403 FORBIDDEN', async () => {
    const { guard, cookies, sessions, staffRepo, rolePermissions } = makeGuard({
      kind: 'staff',
      permissions: ['payments.approve'],
    });
    vi.mocked(cookies.read).mockReturnValue('staff.sig');
    vi.mocked(sessions.load).mockResolvedValue({
      record: {
        id: 'sess-2',
        tokenHash: 'hash',
        userKind: 'staff',
        userId: 'staff-1',
        expiresAt: Date.now() + 100_000,
        absoluteExpiresAt: Date.now() + 200_000,
        lastExtendedAt: Date.now(),
      },
      extended: false,
    });
    vi.mocked(staffRepo.findById).mockResolvedValue({
      id: 'staff-1',
      role: 'CATALOG',
      isActive: true,
    });
    vi.mocked(rolePermissions.forRole).mockResolvedValue(
      new Set(['products.read', 'products.write']),
    );
    const { context } = createContext();

    const err = await guard.canActivate(context).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(ErrorCode.FORBIDDEN);
    expect((err as AppError).status).toBe(403);
  });
});
