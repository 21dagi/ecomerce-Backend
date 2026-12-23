export type UserKind = 'customer' | 'staff';

/** A live session as the API sees it. The raw token never leaves the cookie. */
export interface SessionRecord {
  id: string;
  userKind: UserKind;
  userId: string;
  tokenHash: string;
  /** Epoch ms. */
  expiresAt: number;
  /** Epoch ms. Staff hard maximum; null for customers. */
  absoluteExpiresAt: number | null;
  /** Epoch ms of the last expiry extension (or creation). */
  lastExtendedAt: number;
}

export interface NewSession {
  record: SessionRecord;
  /** Signed cookie value (`token.signature`). */
  cookieValue: string;
}

export interface LoadedSession {
  record: SessionRecord;
  /** True when the expiry was extended and the cookie must be re-sent. */
  extended: boolean;
}
