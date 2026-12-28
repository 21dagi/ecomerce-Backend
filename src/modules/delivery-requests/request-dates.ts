const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** ISO weekday of a calendar day, 1 (Monday) to 7 (Sunday). */
export function isoWeekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
}

export function weekdayName(day: string): string {
  return WEEKDAYS[isoWeekday(day) - 1]!;
}

/** `Sat 2 Jan` */
export function shortDay(day: string): string {
  const month = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
  return `${weekdayName(day).slice(0, 3)} ${Number(day.slice(8))} ${month}`;
}

/** `3:45 PM` in Addis Ababa. */
export function addisTime(value: Date): string {
  return (
    new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Africa/Addis_Ababa',
    })
      .format(value)
      // A special space here would halve how much text fits in one SMS.
      .replace(/\s/g, ' ')
  );
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
