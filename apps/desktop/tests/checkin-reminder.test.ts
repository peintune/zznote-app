import { expect, it } from 'vitest';
import type { CreditsStatus } from '@zznote/shared';
import { needsCheckIn, shanghaiDay } from '../src/renderer/lib/checkin-reminder';
const now = Date.parse('2026-11-19T15:59:59Z');
const status: CreditsStatus = {
  enabled: true,
  pointsPerYuan: 100,
  dailyPoints: 100,
  checkedIn: true,
  date: '2026-11-19',
  awardedPoints: 0,
  wallet: { availableMicros: 1000000, reservedMicros: 0, rechargedMicros: 0, spentMicros: 0 },
};
it('shows a login/checkin reminder until the server confirms today, then reappears at Shanghai midnight', () => {
  expect(needsCheckIn(false, null, now)).toBe(true);
  expect(needsCheckIn(true, null, now)).toBe(true);
  expect(needsCheckIn(true, { ...status, checkedIn: false }, now)).toBe(true);
  expect(needsCheckIn(true, status, now)).toBe(false);
  expect(shanghaiDay(now + 1000)).toBe('2026-11-20');
  expect(needsCheckIn(true, status, now + 1000)).toBe(true);
});
it('closing the floating card silences only today and does not claim server credits', () => {
  expect(needsCheckIn(false, null, now, '2026-11-19')).toBe(false);
  expect(needsCheckIn(true, { ...status, checkedIn: false }, now, '2026-11-19')).toBe(false);
  expect(needsCheckIn(false, null, now + 1000, '2026-11-19')).toBe(true);
});
