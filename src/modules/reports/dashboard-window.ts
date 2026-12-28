import { addisDay } from '../../common/time/addis-today.js';
import type { DashboardRange } from './dto/dashboard.query.js';

const DAY = 86_400_000;
const DAYS: Record<DashboardRange, number> = {
  today: 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

export interface DashboardWindow {
  start: Date;
  end: Date;
  /** The same length of time just before, cut at the same hour. */
  previousStart: Date;
  previousEnd: Date;
  /** One chart point per hour for a single day, else per day. */
  unit: 'hour' | 'day';
  points: number;
}

/** Whole Addis Ababa days, ending now. Ethiopia has no daylight saving. */
export function dashboardWindow(
  range: DashboardRange,
  now = new Date(),
): DashboardWindow {
  const days = DAYS[range];
  const midnight = new Date(`${addisDay(now)}T00:00:00+03:00`).getTime();
  const start = midnight - (days - 1) * DAY;
  return {
    start: new Date(start),
    end: now,
    previousStart: new Date(start - days * DAY),
    previousEnd: new Date(now.getTime() - days * DAY),
    unit: days === 1 ? 'hour' : 'day',
    points: days === 1 ? 24 : days,
  };
}
