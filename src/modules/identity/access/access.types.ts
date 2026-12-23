import type { NodeRequest } from '@nestjs/platform-node';
import type { PermissionCode } from '../../../database/seed/permissions.data.js';
import type { SessionRecord } from '../session/session.types.js';

export type AccessPolicy =
  | { kind: 'public' }
  | { kind: 'customer' }
  | { kind: 'staff'; permissions: readonly PermissionCode[] };

export type StaffRole = 'SUPER_ADMIN' | 'CATALOG' | 'FINANCE' | 'DISPATCH';

export interface CustomerPrincipal {
  kind: 'customer';
  customerId: string;
  session: SessionRecord;
}

export interface StaffPrincipal {
  kind: 'staff';
  staffId: string;
  role: StaffRole;
  permissions: ReadonlySet<string>;
  session: SessionRecord;
}

export type Principal = CustomerPrincipal | StaffPrincipal;

/** The request after `AccessGuard` ran. */
export interface AuthenticatedRequest extends NodeRequest {
  principal?: Principal;
}
