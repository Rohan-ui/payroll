import { matchesDayFilter, unrecordedDayStatus } from './attendance.service';

describe('a working day with no attendance record', () => {
  it('is absent once it has passed, FUTURE until it comes', () => {
    expect(unrecordedDayStatus('2026-11-24', '2026-11-25')).toBe('ABSENT');
    expect(unrecordedDayStatus('2026-11-25', '2026-11-25')).toBe('ABSENT');
    expect(unrecordedDayStatus('2026-11-26', '2026-11-25')).toBe('FUTURE');
  });
});

describe('the day-status filter on the attendance list', () => {
  const rec = (attendance_status: string, late_minutes = 0) => ({ attendance_status, late_minutes });
  it('counts a day the way the day summary does', () => {
    expect(matchesDayFilter(rec('PRESENT'), 'PRESENT', false)).toBe(true);
    expect(matchesDayFilter(rec('HALF_DAY'), 'PRESENT', false)).toBe(false);
    expect(matchesDayFilter(rec('UNPAID_LEAVE'), 'LEAVE', false)).toBe(true);
    expect(matchesDayFilter(rec('PRESENT', 12), 'LATE', false)).toBe(true);
    expect(matchesDayFilter(rec('PRESENT'), 'LATE', false)).toBe(false);
  });
  it('treats no record as absent on a working day only', () => {
    expect(matchesDayFilter(undefined, 'ABSENT', false)).toBe(true);
    expect(matchesDayFilter(undefined, 'ABSENT', true)).toBe(false);
    expect(matchesDayFilter(undefined, 'PRESENT', false)).toBe(false);
  });
});
