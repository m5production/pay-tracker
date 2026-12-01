const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export type CalendarDateParts = {
  year: number;
  month: number;
  day: number;
};

export function parseCalendarDate(value: string): CalendarDateParts | null {
  const match = CALENDAR_DATE_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const [, yearText, monthText, dayText] = match;
  if (!yearText || !monthText || !dayText) {
    return null;
  }

  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const utcTime = Date.UTC(year, month - 1, day);
  const roundTrip = new Date(utcTime);

  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month - 1 ||
    roundTrip.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function calendarDateStartUtc(value: string): Date {
  const parts = parseCalendarDate(value);
  if (!parts) {
    throw new Error(`Invalid calendar date: ${value}`);
  }

  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

export function calendarDateEndExclusiveUtc(value: string): Date {
  return new Date(calendarDateStartUtc(value).getTime() + DAY_MS);
}

function resolveTimeZone(timeZone?: string): string {
  return timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function formatLocalDateTime(value: Date | string, timeZone?: string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const resolvedTimeZone = resolveTimeZone(timeZone);
  const time = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: resolvedTimeZone,
  }).format(date);
  const calendarDate = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: resolvedTimeZone,
  }).format(date);

  return `${time}, ${calendarDate}`;
}

export function currentUtcCalendarDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function shiftCalendarDate(value: string, days: number): string {
  return new Date(calendarDateStartUtc(value).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function formatCalendarDate(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(calendarDateStartUtc(value));
}

export function formatLocalTimestamp(value: Date | string, timeZone?: string): string {
  const date = typeof value === 'string' ? new Date(value) : value;

  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: resolveTimeZone(timeZone),
  }).format(date);
}

export function formatAcceptanceWindowHint(
  startDate: string,
  endDate: string,
  timeZone?: string,
): string {
  const start = calendarDateStartUtc(startDate);
  const endInclusiveMinute = new Date(calendarDateEndExclusiveUtc(endDate).getTime() - MINUTE_MS);

  return `приём с ${formatLocalDateTime(start, timeZone)} до ${formatLocalDateTime(endInclusiveMinute, timeZone)}`;
}
