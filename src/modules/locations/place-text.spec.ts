import { describe, expect, it } from 'vitest';
import { placeKey, placeSearchText, toLatin } from './place-text.js';

describe('placeKey', () => {
  it.each([
    ['6 Kilo', 'Sidist  kilo'],
    ['4-kilo', 'Arat Kilo'],
    ['Qera', 'Kera'],
    ['6kilo', '6 Kilo'],
    ['Jemo1', 'Jemo 1'],
    ['Gergi', 'Gerji'],
    ['Piazza', 'Piassa'],
    ['Mexico', 'MEXIKO'],
    ['Addisu Gebeya', 'Adisu gebeya'],
    ["Mek'elē", 'Mekele'],
    ['ሐያት', 'ሀያት'],
    ['ፀሐይ', 'ጸሀይ'],
    ['6 ኪሎ', 'ስድስት ኪሎ'],
  ])('writes %s and %s the same way', (left, right) => {
    expect(placeKey(left)).toBe(placeKey(right));
  });

  it('keeps different places apart', () => {
    expect(placeKey('5 Kilo')).not.toBe(placeKey('6 Kilo'));
    expect(placeKey('Block 6')).toBe('blok 6');
    expect(placeKey('Church')).toBe('church');
    expect(placeKey('  -- ')).toBe('');
  });
});

describe('placeSearchText', () => {
  it('marks where names start and end, once each', () => {
    expect(placeSearchText(['6 Kilo', 'Sidist Kilo', ''])).toBe(
      '|sidist kilo|',
    );
  });

  it('finds Amharic names in Latin letters', () => {
    expect(toLatin('መገናኛ')).toBe('megenagna');
    expect(toLatin('ቦሌ')).toBe('bole');
    expect(placeSearchText(['አራት ኪሎ'])).toBe('|አራት ኪሎ|arat kilo|');
  });
});
