import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customerOauthAccounts,
  customerPreferences,
  customers,
} from '../../database/schema/index.js';
import {
  profileColumns,
  toCustomerProfile,
  type CustomerProfile,
} from './customer-profile.mapper.js';
import type { GoogleIdentity } from './google-id-token.verifier.js';

/** Customer rows and their Google links. */
@Injectable()
export class CustomerRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findCredentialsByEmail(email: string) {
    const [row] = await this.db
      .select({ id: customers.id, passwordHash: customers.passwordHash })
      .from(customers)
      .where(eq(customers.email, email))
      .limit(1);
    return row ?? null;
  }

  async findProfile(id: string): Promise<CustomerProfile | null> {
    const row = await this.db.query.customers.findFirst({
      where: { id },
      columns: profileColumns,
    });
    return row ? toCustomerProfile(row) : null;
  }

  /** Creates a customer with a password and default preferences, in one transaction. */
  async createWithPassword(input: {
    fullName: string;
    email: string;
    passwordHash: string;
  }): Promise<CustomerProfile> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(customers).values(input).returning({
        id: customers.id,
        fullName: customers.fullName,
        email: customers.email,
        emailVerifiedAt: customers.emailVerifiedAt,
        phone: customers.phone,
        avatarUrl: customers.avatarUrl,
      });
      await tx.insert(customerPreferences).values({ customerId: row!.id });
      return toCustomerProfile(row!);
    });
  }

  async updateProfile(
    id: string,
    values: { fullName: string; phone: string | null },
  ): Promise<void> {
    await this.db.update(customers).set(values).where(eq(customers.id, id));
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db
      .update(customers)
      .set({ passwordHash })
      .where(eq(customers.id, id));
  }

  /**
   * Resolves a verified Google identity to a customer, per docs/db/02-identity.md:
   * an existing link by `sub`, else a customer with the same email when Google
   * says it is verified, else a new customer. Returns the customer id.
   */
  linkGoogleIdentity(
    identity: GoogleIdentity,
  ): Promise<{ customerId: string } | { conflict: true }> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const claims = this.claimColumns(identity, now);

      const [linked] = await tx
        .update(customerOauthAccounts)
        .set(claims)
        .where(
          and(
            eq(customerOauthAccounts.provider, 'google'),
            eq(customerOauthAccounts.providerSub, identity.sub),
          ),
        )
        .returning({ customerId: customerOauthAccounts.customerId });
      if (linked) return { customerId: linked.customerId };

      const verifiedEmail = identity.emailVerified ? identity.email : null;
      let customerId: string | undefined;
      if (verifiedEmail) {
        customerId = await this.findIdByEmail(tx, verifiedEmail);
        if (customerId) {
          const [existingLink] = await tx
            .select({ id: customerOauthAccounts.id })
            .from(customerOauthAccounts)
            .where(
              and(
                eq(customerOauthAccounts.customerId, customerId),
                eq(customerOauthAccounts.provider, 'google'),
              ),
            )
            .limit(1);
          // The account is already linked to a different Google account.
          if (existingLink) return { conflict: true };
          await this.adoptGoogleProfile(tx, customerId, identity, now);
        }
      }
      customerId ??= await this.createFromGoogle(
        tx,
        identity,
        verifiedEmail,
        now,
      );

      await tx.insert(customerOauthAccounts).values({
        customerId,
        provider: 'google',
        providerSub: identity.sub,
        createdAt: now,
        ...claims,
      });
      return { customerId };
    });
  }

  private async findIdByEmail(
    tx: Transaction,
    email: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.email, email))
      .limit(1);
    return row?.id;
  }

  /** Google verified this email: mark it verified and fill an empty avatar. */
  private async adoptGoogleProfile(
    tx: Transaction,
    customerId: string,
    identity: GoogleIdentity,
    now: Date,
  ): Promise<void> {
    await tx
      .update(customers)
      .set({
        emailVerifiedAt: sql`coalesce(${customers.emailVerifiedAt}, ${now})`,
        avatarUrl: sql`coalesce(${customers.avatarUrl}, ${identity.picture})`,
      })
      .where(eq(customers.id, customerId));
  }

  private async createFromGoogle(
    tx: Transaction,
    identity: GoogleIdentity,
    verifiedEmail: string | null,
    now: Date,
  ): Promise<string> {
    const fullName =
      identity.name ||
      [identity.givenName, identity.familyName].filter(Boolean).join(' ') ||
      verifiedEmail?.split('@')[0] ||
      'Google user';
    const [row] = await tx
      .insert(customers)
      .values({
        fullName,
        // An unverified Google email never claims the address.
        email: verifiedEmail,
        emailVerifiedAt: verifiedEmail ? now : null,
        avatarUrl: identity.picture,
      })
      .returning({ id: customers.id });
    await tx.insert(customerPreferences).values({ customerId: row!.id });
    return row!.id;
  }

  private claimColumns(identity: GoogleIdentity, now: Date) {
    return {
      email: identity.email,
      emailVerified: identity.emailVerified,
      name: identity.name,
      givenName: identity.givenName,
      familyName: identity.familyName,
      pictureUrl: identity.picture,
      locale: identity.locale,
      hostedDomain: identity.hostedDomain,
      rawClaims: identity.claims,
      lastLoginAt: now,
    };
  }
}
