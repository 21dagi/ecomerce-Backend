export const PG_UNIQUE_VIOLATION = '23505';

export interface PostgresErrorInfo {
  /** SQLSTATE, five digits or capitals. */
  code: string;
  constraint?: string;
}

/**
 * Drizzle wraps driver errors (`DrizzleQueryError.cause`), so walk the cause
 * chain for a Postgres SQLSTATE.
 */
export function findPostgresError(
  error: unknown,
): PostgresErrorInfo | undefined {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 5 && typeof current === 'object' && current !== null;
    depth++
  ) {
    const { code, constraint } = current as {
      code?: unknown;
      constraint?: unknown;
    };
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      return typeof constraint === 'string' ? { code, constraint } : { code };
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** True for a unique violation, optionally only on the named constraint or index. */
export function isUniqueViolation(
  error: unknown,
  constraint?: string,
): boolean {
  const info = findPostgresError(error);
  return (
    info?.code === PG_UNIQUE_VIOLATION &&
    (constraint === undefined || info.constraint === constraint)
  );
}
