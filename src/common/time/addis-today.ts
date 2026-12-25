/** Addis Ababa calendar day as `YYYY-MM-DD`. */
export function addisToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Addis_Ababa',
  }).format(now);
}

export function addisDay(value: Date | string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Addis_Ababa',
  }).format(typeof value === 'string' ? new Date(value) : value);
}
