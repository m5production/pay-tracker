import { describe, expect, it } from 'vitest';

import {
  calendarDateEndExclusiveUtc,
  calendarDateStartUtc,
  currentUtcCalendarDate,
  formatAcceptanceWindowHint,
  formatCalendarDate,
  formatLocalDateTime,
  formatLocalTimestamp,
  parseCalendarDate,
  shiftCalendarDate,
} from './date-boundaries';

describe('calendar date boundaries', () => {
  it('parses only valid calendar dates', () => {
    expect(parseCalendarDate('2026-02-28')).toEqual({ year: 2026, month: 2, day: 28 });
    expect(parseCalendarDate('2026-02-30')).toBeNull();
    expect(parseCalendarDate('30.11.2026')).toBeNull();
  });

  it('uses UTC midnight and exclusive next-day end for date-only values', () => {
    expect(calendarDateStartUtc('2026-11-30').toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(calendarDateEndExclusiveUtc('2026-11-30').toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('formats exact acceptance boundaries in the user time zone', () => {
    expect(formatAcceptanceWindowHint('2026-11-30', '2026-11-30', 'Europe/Moscow')).toBe(
      'приём с 03:00, 30 ноября до 02:59, 1 декабря',
    );
  });

  it('formats timestamps in local time with time first', () => {
    expect(formatLocalDateTime('2026-11-30T21:30:00.000Z', 'UTC')).toBe('21:30, 30 ноября');
  });

  it('computes the current UTC calendar date and day shifts', () => {
    expect(currentUtcCalendarDate(new Date('2026-11-30T23:30:00.000Z'))).toBe('2026-11-30');
    expect(shiftCalendarDate('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftCalendarDate('2026-12-01', -1)).toBe('2026-11-30');
  });

  it('formats calendar dates in Russian without timezone conversion', () => {
    expect(formatCalendarDate('2026-11-30')).toBe('30 ноября 2026 г.');
  });

  it('formats full timestamps with year in the user time zone', () => {
    expect(formatLocalTimestamp('2026-11-30T21:30:00.000Z', 'Europe/Moscow')).toBe(
      '01.12.2026, 00:30',
    );
  });
});
