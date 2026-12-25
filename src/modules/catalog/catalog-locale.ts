export type CatalogLocale = 'en' | 'am' | 'om';

export function parseCatalogLocale(value: unknown): CatalogLocale {
  return value === 'am' || value === 'om' ? value : 'en';
}

export function localizedName(
  locale: CatalogLocale,
  english: string,
  am?: string | null,
  om?: string | null,
): string {
  if (locale === 'am' && am?.trim()) return am.trim();
  if (locale === 'om' && om?.trim()) return om.trim();
  return english;
}
