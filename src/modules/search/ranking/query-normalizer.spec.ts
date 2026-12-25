import { describe, expect, it } from 'vitest';
import { normalizeSearchQuery } from './query-normalizer.js';
import { expandSearchTokens } from './synonym-map.js';
import { buildSearchTsquery } from './tsquery-builder.js';

describe('normalizeSearchQuery', () => {
  it('folds case, spaces, and detects SKU-like queries', () => {
    expect(normalizeSearchQuery('  Dell   Latitude  ')).toMatchObject({
      text: 'dell latitude',
      tokens: ['dell', 'latitude'],
      skuLike: false,
    });
    expect(normalizeSearchQuery('LAT-5440').skuLike).toBe(true);
  });
});

describe('buildSearchTsquery', () => {
  it('prefixes tokens and expands laptop synonyms', () => {
    const query = buildSearchTsquery(['notebook'], 'notebook');
    expect(query.prefix).toContain('laptop:*');
    expect(query.prefix).toContain('notebook:*');
    expect(expandSearchTokens(['wifi'])).toEqual(
      expect.arrayContaining(['wifi', 'wi-fi', 'wireless']),
    );
  });
});
