import { describe, expect, test } from 'vitest';
import { formatDob, localToday } from './dates';

describe('formatDob', () => {
  test('a birth date never moves back a day in US time zones', () => {
    // vitest.config sets TZ=America/Chicago, where the old code showed 12/31/1989.
    expect(formatDob('1990-01-01T00:00:00.000Z')).toBe(new Date(Date.UTC(1990, 0, 1)).toLocaleDateString(undefined, { timeZone: 'UTC' }));
    expect(formatDob('1990-01-01T00:00:00.000Z')).toMatch(/1990/);
    expect(formatDob('1990-01-01T00:00:00.000Z')).not.toMatch(/31/);
  });
  test('empty stays empty', () => expect(formatDob(null)).toBe(''));
});

describe('localToday', () => {
  test('uses the local date, not the UTC one, on a US evening', () => {
    const eveningInChicago = new Date('2026-11-03T20:30:00-06:00'); // already Nov 4 in UTC
    expect(localToday(eveningInChicago)).toBe('2026-11-03');
  });
});
