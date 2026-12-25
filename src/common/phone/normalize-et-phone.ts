/**
 * Ethiopian mobile numbers stored as `+251` plus 9 digits starting with 7 or 9.
 * Accepts `09…`, `07…`, `+251…`, `251…`, and the 9-digit local form.
 */
export function normalizeEtPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let local: string | null = null;
  if (digits.length === 12 && digits.startsWith('251')) {
    local = digits.slice(3);
  } else if (digits.length === 10 && digits.startsWith('0')) {
    local = digits.slice(1);
  } else if (digits.length === 9) {
    local = digits;
  }
  if (!local || !/^[79]\d{8}$/.test(local)) return null;
  return `+251${local}`;
}
