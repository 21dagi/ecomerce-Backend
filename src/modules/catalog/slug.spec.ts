import { describe, expect, it } from 'vitest';
import { slugify } from './slug.js';

describe('slugify', () => {
  it('lowercases, strips punctuation and trims hyphens', () => {
    expect(slugify('  Dell Latitude  ')).toBe('dell-latitude');
    expect(slugify('HP / EliteBook')).toBe('hp-elitebook');
  });

  it('keeps letters from other scripts', () => {
    expect(slugify('ላፕቶፖች')).toBe('ላፕቶፖች');
  });
});
