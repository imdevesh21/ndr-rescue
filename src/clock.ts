/**
 * All date rules live here. The TMS thinks in IST: today to 3 days ahead, never a Sunday.
 * Dates are plain "YYYY-MM-DD" strings so no timezone can sneak in later.
 */
export type Slot = 'morning' | 'afternoon' | 'evening';
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];

const IST_MS = 5.5 * 3600_000;
/** Last IST hour at which a same-day slot can still be booked. */
const SAME_DAY_CUTOFF: Record<Slot, number> = { morning: 9, afternoon: 13, evening: 17 };

/** Tests can freeze time with FAKE_NOW; production ignores it. */
export function now(): Date {
  const fake = process.env.NODE_ENV === 'test' && process.env.FAKE_NOW;
  return fake ? new Date(fake) : new Date();
}

export function today(at = now()): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

export function istHour(at = now()): number {
  return new Date(at.getTime() + IST_MS).getUTCHours();
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
}

export function weekday(date: string): number {
  return new Date(date + 'T00:00:00Z').getUTCDay();
}

export function daysFromToday(date: string): number {
  return Math.round((Date.parse(date) - Date.parse(today())) / 86400_000);
}

export type DateProblem = 'sunday' | 'too_far' | 'past' | 'slot_passed' | null;

export function dateProblem(date: string, slot: Slot): DateProblem {
  const d = daysFromToday(date);
  if (d < 0) return 'past';
  if (weekday(date) === 0) return 'sunday';
  if (d > 3) return 'too_far';
  if (d === 0 && istHour() > SAME_DAY_CUTOFF[slot]) return 'slot_passed';
  return null;
}

/**
 * Closest bookable day to what the customer asked for: go forward first
 * (Sunday becomes Monday), and only go back if the 3-day window ends.
 */
export function nearestValid(date: string, slot: Slot): string {
  for (let d = Math.max(0, daysFromToday(date)); d <= 3; d++) {
    const c = addDays(today(), d);
    if (!dateProblem(c, slot)) return c;
  }
  for (let d = 3; d >= 0; d--) {
    const c = addDays(today(), d);
    if (!dateProblem(c, slot)) return c;
  }
  throw new Error('no bookable day'); // impossible: a 4-day window has at most one Sunday
}
