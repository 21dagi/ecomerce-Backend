import { escapeTsqueryToken } from './query-normalizer.js';
import { expandSearchTokens } from './synonym-map.js';

export type SearchTsquery = {
  prefix: string | null;
  plain: string;
};

/**
 * Build a prefix tsquery (`laptop:* & dell:*`) so partial typing still hits
 * the GIN index. Synonyms are OR-ed inside each original token group.
 */
export function buildSearchTsquery(
  tokens: string[],
  plain: string,
): SearchTsquery {
  const groups = tokens
    .map((token) => {
      const variants = expandSearchTokens([token])
        .map(escapeTsqueryToken)
        .filter((value) => value.length > 0);
      if (!variants.length) return null;
      const prefixed = variants.map((value) => `${value}:*`);
      return prefixed.length === 1 ? prefixed[0]! : `(${prefixed.join(' | ')})`;
    })
    .filter((group): group is string => Boolean(group));

  return {
    prefix: groups.length ? groups.join(' & ') : null,
    plain,
  };
}
