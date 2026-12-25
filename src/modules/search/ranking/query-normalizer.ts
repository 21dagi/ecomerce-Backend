export type NormalizedSearchQuery = {
  raw: string;
  text: string;
  tokens: string[];
  skuLike: boolean;
};

const TOKEN_SPLIT = /[^a-z0-9+.#-]+/i;

/** Fold, trim, and tokenize a shopper query before matching. */
export function normalizeSearchQuery(raw: string): NormalizedSearchQuery {
  const folded = raw.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const text = folded.toLowerCase();
  const tokens = text
    .split(TOKEN_SPLIT)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const skuLike =
    tokens.length === 1 &&
    /[0-9]/.test(tokens[0] ?? '') &&
    /^[a-z0-9][a-z0-9._-]{2,}$/i.test(tokens[0] ?? '');
  return { raw: folded, text, tokens, skuLike };
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function escapeTsqueryToken(value: string) {
  return value.replace(/[^a-z0-9]/gi, '');
}
