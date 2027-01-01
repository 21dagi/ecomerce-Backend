import type { staffRole } from '../schema/enums.js';

/**
 * Accounts for people who try the API from its documentation. They exist only
 * while `SWAGGER_PASSWORD` is set, which is also their password.
 */
export const REVIEWER_CUSTOMER = {
  email: 'customer.reviewer@example.com',
  fullName: 'Reviewer Customer',
} as const;

export interface StaffReviewer {
  role: (typeof staffRole.enumValues)[number];
  email: string;
  fullName: string;
}

export const REVIEWER_STAFF: readonly StaffReviewer[] = [
  {
    role: 'SUPER_ADMIN',
    email: 'admin.reviewer@example.com',
    fullName: 'Reviewer Admin',
  },
  {
    role: 'CATALOG',
    email: 'catalog.reviewer@example.com',
    fullName: 'Reviewer Catalog',
  },
  {
    role: 'FINANCE',
    email: 'finance.reviewer@example.com',
    fullName: 'Reviewer Finance',
  },
  {
    role: 'DISPATCH',
    email: 'dispatch.reviewer@example.com',
    fullName: 'Reviewer Dispatch',
  },
];
