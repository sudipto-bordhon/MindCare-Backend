import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDhakaCheckInDate } from './localDate.js';

test('Dhaka check-in day changes at 10:00 AM', () => {
  assert.equal(getDhakaCheckInDate(new Date('2026-12-01T03:59:00.000Z')), '2026-11-30');
  assert.equal(getDhakaCheckInDate(new Date('2026-12-01T04:00:00.000Z')), '2026-12-01');
});

test('check-ins just after Dhaka midnight still count toward the previous day', () => {
  assert.equal(getDhakaCheckInDate(new Date('2026-12-01T18:01:00.000Z')), '2026-12-01');
});
