/**
 * A one-line description of a thrown value for logs. Node reports a failed
 * dual-stack connect (`localhost` → ::1 and 127.0.0.1) as an AggregateError
 * with an empty message, so it lists the inner errors. It falls back to the
 * error code (e.g. `ECONNREFUSED`) when the message is empty.
 */
export function describeError(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.map(describeError).join('; ');
  }
  if (error instanceof Error) {
    const { code } = error as { code?: unknown };
    return (
      error.message || (typeof code === 'string' ? code : '') || error.name
    );
  }
  return String(error);
}
