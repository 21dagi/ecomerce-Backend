import { isoWeekday, shortDay, weekdayName } from './request-dates.js';

/** Why a driver cannot be asked for this day, in words for staff. Null: they can. */
export function whyUnavailable(
  driver: {
    status: string;
    active: boolean;
    companyActive: boolean;
    hasVehicle: boolean;
    availableDays: readonly number[];
    awayUntil: string | null;
  },
  day: string,
): string | null {
  if (driver.status !== 'approved') return 'Not approved yet';
  if (!driver.active) return 'Inactive';
  if (!driver.companyActive) return 'Their company is inactive';
  if (!driver.hasVehicle || driver.availableDays.length === 0) {
    return 'Details missing';
  }
  if (driver.awayUntil && driver.awayUntil >= day) {
    return `Away until ${shortDay(driver.awayUntil)}`;
  }
  if (!driver.availableDays.includes(isoWeekday(day))) {
    return `Not available on ${weekdayName(day)}`;
  }
  return null;
}
