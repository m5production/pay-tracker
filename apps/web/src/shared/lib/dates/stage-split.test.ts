import { describe, expect, it } from 'vitest';

import { generateStageEndDates } from './stage-split';

describe('generateStageEndDates', () => {
  it('splits weekly into 7-day chunks ending on the collection end date', () => {
    expect(generateStageEndDates('2026-03-01', '2026-03-20', 'weekly')).toEqual([
      '2026-03-07',
      '2026-03-14',
      '2026-03-20',
    ]);
  });

  it('splits monthly by calendar months', () => {
    expect(generateStageEndDates('2026-01-15', '2026-04-14', 'monthly')).toEqual([
      '2026-02-15',
      '2026-03-16',
      '2026-04-14',
    ]);
  });

  it('handles month-end edge cases like the server rule', () => {
    expect(generateStageEndDates('2026-01-31', '2026-04-30', 'monthly')).toEqual([
      '2026-02-28',
      '2026-04-01',
      '2026-04-30',
    ]);
  });

  it('returns a single stage when the period is shorter than one chunk', () => {
    expect(generateStageEndDates('2026-03-01', '2026-03-05', 'weekly')).toEqual(['2026-03-05']);
  });
});
