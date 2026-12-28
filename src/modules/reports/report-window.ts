import { addisDay } from '../../common/time/addis-today.js';

const DAY = 86_400_000;

export type ReportUnit = 'day' | 'week' | 'month';

export interface ReportWindow {
  from: string;
  to: string;
  start: Date;
  /** First moment after the period, or now. */
  end: Date;
  days: number;
  /** The same number of days just before. Empty when everything is shown. */
  previousStart: Date;
  previousEnd: Date;
  comparable: boolean;
  /** One chart point per day, week or month, so a long period stays readable. */
  unit: ReportUnit;
}

/** Midnight in Addis Ababa. Ethiopia has no daylight saving. */
const midnight = (day: string) => new Date(`${day}T00:00:00+03:00`).getTime();

export function reportWindow(
  range: { from?: string; to?: string },
  firstOrderAt: Date | null,
  now = new Date(),
): ReportWindow {
  const today = addisDay(now);
  const to = range.to && range.to < today ? range.to : today;
  const first = range.from ?? addisDay(firstOrderAt ?? now);
  const from = first < to ? first : to;
  const start = midnight(from);
  const days = Math.round((midnight(to) - start) / DAY) + 1;
  const end = Math.min(midnight(to) + DAY, now.getTime());
  const comparable = range.from !== undefined;
  return {
    from,
    to,
    start: new Date(start),
    end: new Date(end),
    days,
    // Cut at the same hour, so half a day is not compared with a full one.
    previousStart: new Date(comparable ? start - days * DAY : start),
    previousEnd: new Date(comparable ? end - days * DAY : start),
    comparable,
    unit: days <= 62 ? 'day' : days <= 366 ? 'week' : 'month',
  };
}

/** First day of the week (Monday) or month a day belongs to. */
export function bucketOf(day: string, unit: ReportUnit): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (unit === 'week') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  }
  if (unit === 'month') date.setUTCDate(1);
  return date.toISOString().slice(0, 10);
}

/** Every chart point of the period, also the ones without a sale. */
export function buckets(window: ReportWindow): string[] {
  const list: string[] = [];
  const date = new Date(`${bucketOf(window.from, window.unit)}T00:00:00Z`);
  for (;;) {
    const day = date.toISOString().slice(0, 10);
    if (day > window.to) return list;
    list.push(day);
    if (window.unit === 'month') date.setUTCMonth(date.getUTCMonth() + 1);
    else date.setUTCDate(date.getUTCDate() + (window.unit === 'week' ? 7 : 1));
  }
}

export function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY)
    .toISOString()
    .slice(0, 10);
}
