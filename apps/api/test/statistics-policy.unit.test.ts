import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectionsIntersectPeriod,
  paymentDateWithinPeriod,
} from '../src/statistics/statistics-policy.js';

test('collection period intersection uses inclusive date-only boundaries', () => {
  assert.equal(
    collectionsIntersectPeriod('2026-01-10', '2026-01-20', '2026-01-01', '2026-01-09'),
    false,
  );
  assert.equal(
    collectionsIntersectPeriod('2026-01-10', '2026-01-20', '2026-01-01', '2026-01-10'),
    true,
  );
  assert.equal(
    collectionsIntersectPeriod('2026-01-10', '2026-01-20', '2026-01-20', '2026-01-31'),
    true,
  );
  assert.equal(
    collectionsIntersectPeriod('2026-01-10', '2026-01-20', '2026-01-21', '2026-01-31'),
    false,
  );
});

test('payment date period uses UTC calendar date and inclusive boundaries', () => {
  assert.equal(
    paymentDateWithinPeriod(new Date('2026-01-01T00:00:00.000Z'), '2026-01-01', '2026-01-31'),
    true,
  );
  assert.equal(
    paymentDateWithinPeriod(new Date('2026-01-31T00:00:00.000Z'), '2026-01-01', '2026-01-31'),
    true,
  );
  assert.equal(
    paymentDateWithinPeriod(new Date('2026-02-01T00:00:00.000Z'), '2026-01-01', '2026-01-31'),
    false,
  );
  assert.equal(
    paymentDateWithinPeriod(new Date('2026-01-01T23:59:59.000Z'), '2026-01-01', '2026-01-31'),
    true,
  );
});
