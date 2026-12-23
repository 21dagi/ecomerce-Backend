import type { customers } from '../../database/schema/index.js';

/** What the storefront may see about the signed-in customer. Never the password hash or staff notes. */
export interface CustomerProfile {
  id: string;
  fullName: string;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  avatarUrl: string | null;
}

type CustomerRow = Pick<
  typeof customers.$inferSelect,
  'id' | 'fullName' | 'email' | 'emailVerifiedAt' | 'phone' | 'avatarUrl'
>;

export const profileColumns = {
  id: true,
  fullName: true,
  email: true,
  emailVerifiedAt: true,
  phone: true,
  avatarUrl: true,
} as const;

export function toCustomerProfile(row: CustomerRow): CustomerProfile {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
    phone: row.phone,
    avatarUrl: row.avatarUrl,
  };
}
