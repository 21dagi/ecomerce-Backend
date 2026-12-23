import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type {
  AuthenticatedRequest,
  CustomerPrincipal,
  StaffPrincipal,
} from './access.types.js';

function principalOf(context: ExecutionContext) {
  return context.switchToHttp().getRequest<AuthenticatedRequest>().principal;
}

/** The signed-in customer. Use only on `@CustomerAuth()` routes. */
export const CurrentCustomer = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CustomerPrincipal => {
    const principal = principalOf(context);
    if (principal?.kind !== 'customer') {
      throw new Error(
        '@CurrentCustomer() used on a route without @CustomerAuth()',
      );
    }
    return principal;
  },
);

/** The signed-in staff member. Use only on `@StaffAuth()` routes. */
export const CurrentStaff = createParamDecorator(
  (_data: unknown, context: ExecutionContext): StaffPrincipal => {
    const principal = principalOf(context);
    if (principal?.kind !== 'staff') {
      throw new Error('@CurrentStaff() used on a route without @StaffAuth()');
    }
    return principal;
  },
);
