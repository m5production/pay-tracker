import { shiftCalendarDate } from './date-boundaries';

const DAY_MS = 24 * 60 * 60 * 1000;

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthlyPeriodEnd(startDate: string): string {
  const [year, month, day] = startDate.split('-').map(Number);
  if (!year || !month || !day) {
    throw new Error(`Invalid calendar date: ${startDate}`);
  }
  const firstOfNextMonth = Date.UTC(year, month, 1);
  const candidate = new Date(firstOfNextMonth + (day - 1) * DAY_MS);
  const nextMonthIndex = new Date(firstOfNextMonth).getUTCMonth();
  const end =
    candidate.getUTCMonth() === nextMonthIndex ? candidate : new Date(Date.UTC(year, month + 1, 0));
  return toIso(end);
}

/**
 * Mirrors the server-side stage generation rule (apps/api stage-policy):
 * weekly chunks of 7 days or calendar-month chunks starting at the collection
 * start date; the final stage always ends on the collection end date.
 */
export function generateStageEndDates(
  collectionStartDate: string,
  collectionEndDate: string,
  frequency: 'weekly' | 'monthly',
): string[] {
  const endDates: string[] = [];
  let cursor = collectionStartDate;

  while (cursor <= collectionEndDate) {
    const periodEnd =
      frequency === 'weekly' ? shiftCalendarDate(cursor, 6) : monthlyPeriodEnd(cursor);
    const endDate = periodEnd < collectionEndDate ? periodEnd : collectionEndDate;
    endDates.push(endDate);
    cursor = shiftCalendarDate(endDate, 1);
  }

  return endDates;
}
