/**
 * One spelling for the many ways people write a place: "6 kilo" and "Sidist
 * Kilo", "Qera" and "Kera", Amharic letters that sound the same. The names in
 * the database and what a customer types both go through it.
 */
export function placeKey(text: string): string {
  return foldLatin(foldEthiopic(text.normalize('NFKD').toLowerCase()))
    .split(' ')
    .map((word, index, words) => numberWord(word, words[index + 1]))
    .join(' ');
}

/**
 * What a search runs on. The bars mark where a name starts and ends, so an
 * exact name can be told from a word inside a longer one.
 */
export function placeSearchText(names: readonly string[]): string {
  const keys = new Set<string>();
  for (const name of names) {
    keys.add(placeKey(name));
    // Many places have only an Amharic name. This finds them in Latin letters.
    if (ETHIOPIC.test(name)) keys.add(placeKey(toLatin(name)));
  }
  keys.delete('');
  return `|${[...keys].join('|')}|`;
}

const ETHIOPIC = /[\u1200-\u137f]/;

function foldLatin(text: string): string {
  return (
    text
      .replace(/[\u0300-\u036f'’`ʼ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      // "6kilo" is "6 kilo".
      .replace(/(\d)(?=\p{L})|(\p{L})(?=\d)/gu, '$& ')
      .replace(/zz/g, 's')
      .replace(/j/g, 'g')
      .replace(/q/g, 'k')
      .replace(/c(?!h)/g, 'k')
      .replace(/([a-z])\1+/g, '$1')
      .trim()
  );
}

/** The hills around the university are known by a number and by its name. */
const KILO: Record<string, string> = {
  '3': 'sost',
  '4': 'arat',
  '5': 'amist',
  '6': 'sidist',
};
const KILO_AMHARIC: Record<string, string> = {
  '3': 'ሶስት',
  '4': 'አራት',
  '5': 'አምስት',
  '6': 'ስድስት',
};

function numberWord(word: string, next: string | undefined): string {
  if (next === 'kilo') return KILO[word] ?? word;
  if (next === 'ኪሎ') return KILO_AMHARIC[word] ?? word;
  return word;
}

/** Each consonant has a row of eight letters in Unicode, one per vowel. */
const SAME_SOUND: readonly [from: number, to: number][] = [
  [0x1210, 0x1200], // ሐ to ሀ
  [0x1280, 0x1200], // ኀ to ሀ
  [0x12b8, 0x1200], // ኸ to ሀ
  [0x1220, 0x1230], // ሠ to ሰ
  [0x12d0, 0x12a0], // ዐ to አ
  [0x1340, 0x1338], // ፀ to ጸ
];

function foldEthiopic(text: string): string {
  return text.replace(/[\u1200-\u137f]/g, (letter) => {
    const code = letter.charCodeAt(0);
    const row = SAME_SOUND.find(([from]) => code >= from && code < from + 8);
    return row ? String.fromCharCode(row[1] + code - row[0]) : letter;
  });
}

const VOWELS = ['e', 'u', 'i', 'a', 'e', '', 'o', 'wa'];
const CONSONANTS: Record<number, string> = {
  0x1200: 'h',
  0x1208: 'l',
  0x1210: 'h',
  0x1218: 'm',
  0x1220: 's',
  0x1228: 'r',
  0x1230: 's',
  0x1238: 'sh',
  0x1240: 'k',
  0x1260: 'b',
  0x1268: 'v',
  0x1270: 't',
  0x1278: 'ch',
  0x1280: 'h',
  0x1290: 'n',
  0x1298: 'gn',
  0x12a0: '',
  0x12a8: 'k',
  0x12b8: 'h',
  0x12c8: 'w',
  0x12d0: '',
  0x12d8: 'z',
  0x12e0: 'zh',
  0x12e8: 'y',
  0x12f0: 'd',
  0x1300: 'j',
  0x1308: 'g',
  0x1320: 't',
  0x1328: 'ch',
  0x1330: 'p',
  0x1338: 'ts',
  0x1340: 'ts',
  0x1348: 'f',
  0x1350: 'p',
};

/** Close to how people write Amharic names in Latin letters. */
export function toLatin(text: string): string {
  return text.replace(/[\u1200-\u1357]/g, (letter) => {
    const code = letter.charCodeAt(0);
    const consonant = CONSONANTS[code - (code % 8)];
    if (consonant === undefined) return '';
    // አ alone is said "a", unlike the first letter of other rows.
    const vowel = VOWELS[code % 8]!;
    return consonant === '' && vowel === 'e' && code % 8 === 0
      ? 'a'
      : consonant + vowel;
  });
}
