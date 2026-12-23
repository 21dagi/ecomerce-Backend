import { SetMetadata } from '@nestjs/common';
import type { PermissionCode } from '../../../database/seed/permissions.data.js';
import type { AccessPolicy } from './access.types.js';

export const ACCESS_POLICY = 'gibe:access-policy';

// Every route declares exactly one of these, on the handler or its controller.
// A route without one is refused (`403 ACCESS_POLICY_MISSING`).

/** Anyone may call the route. */
export const Public = () =>
  SetMetadata(ACCESS_POLICY, { kind: 'public' } satisfies AccessPolicy);

/** A signed-in customer. A staff session does not count. */
export const CustomerAuth = () =>
  SetMetadata(ACCESS_POLICY, { kind: 'customer' } satisfies AccessPolicy);

/**
 * An active staff member holding every listed permission. With no codes, any
 * active staff member. A customer session does not count.
 */
export const StaffAuth = (...permissions: PermissionCode[]) =>
  SetMetadata(ACCESS_POLICY, {
    kind: 'staff',
    permissions,
  } satisfies AccessPolicy);
