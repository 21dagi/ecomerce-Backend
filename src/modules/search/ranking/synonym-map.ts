const SYNONYM_GROUPS = [
  ['laptop', 'notebook', 'laptops'],
  ['wifi', 'wi-fi', 'wlan', 'wireless'],
  ['ssd', 'nvme', 'solidstate'],
  ['monitor', 'display', 'screen'],
  ['router', 'accesspoint', 'ap'],
  ['printer', 'mfp'],
  ['hdd', 'harddrive', 'harddisk'],
  ['pc', 'desktop', 'computer'],
  ['ups', 'inverter'],
] as const;

const LOOKUP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  const unique = [...new Set(group.map((term) => term.toLowerCase()))];
  for (const term of unique) LOOKUP.set(term, unique);
}

/** Expand catalog synonyms so "notebook" also matches laptop titles. */
export function expandSearchTokens(tokens: string[]): string[] {
  const expanded = new Set<string>();
  for (const token of tokens) {
    expanded.add(token);
    for (const synonym of LOOKUP.get(token) ?? []) expanded.add(synonym);
  }
  return [...expanded];
}
