import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  calculatePrayerStreak,
  type PrayerLog,
} from '@/lib/streak/prayer-streak';
import { addCalendarDays } from '@/lib/planner/time';

const complete: Omit<PrayerLog, 'date'> = {
  fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true,
};
const missed: Omit<PrayerLog, 'date'> = {
  fajr: false, dhuhr: false, asr: false, maghrib: false, isha: false,
};

function logsFrom(start: string, days: readonly Omit<PrayerLog, 'date'>[]): PrayerLog[] {
  return days.map((prayers, index) => ({ date: addCalendarDays(start, index), ...prayers }));
}

function withToday(logs: readonly PrayerLog[]): string {
  return addCalendarDays(logs.at(-1)?.date ?? '2026-01-01', 1);
}

{
  const logs = logsFrom('2026-01-01', Array(7).fill(complete));
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.current, 7);
  assert.equal(result.freezeBalance, 1, 'seven qualified days earn one freeze');
  assert.equal(result.historicalDays['2026-01-07'], 'qualified');
}

{
  const logs = logsFrom('2026-01-01', [...Array(10).fill(complete), missed]);
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.current, 10, 'a frozen miss preserves current streak');
  assert.equal(result.freezeBalance, 0);
  assert.equal(result.qualifiedSinceFreeze, 3, 'a frozen miss preserves earn progress');
  assert.equal(result.usedToday, true);
  assert.equal(result.historicalDays['2026-01-11'], 'frozen');
}

{
  const logs = logsFrom('2026-01-01', [complete, complete, complete, missed]);
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.current, 0);
  assert.equal(result.qualifiedSinceFreeze, 0, 'a miss without a freeze resets earn progress');
  assert.equal(result.historicalDays['2026-01-04'], 'missed');
}

{
  const logs = logsFrom('2026-01-01', [...Array(7).fill(complete), missed, missed]);
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.historicalDays['2026-01-08'], 'frozen');
  assert.equal(result.historicalDays['2026-01-09'], 'missed');
  assert.equal(result.current, 0, 'a second miss without another freeze resets the streak');
}

{
  const logs = logsFrom('2026-01-01', Array(15).fill(complete));
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.freezeBalance, 2, 'freeze balance is capped at two');
  assert.equal(result.historicalDays['2026-01-14'], 'qualified');
  assert.equal(result.historicalDays['2026-01-15'], 'qualified');
  assert.equal(result.current, 15);
  assert.equal(result.freezeBalance, 2);
  assert.equal(result.qualifiedSinceFreeze, 0, 'the earn counter remains zero at the freeze cap');
}

{
  const logs = logsFrom('2026-01-01', [complete, complete, complete, missed, complete, complete]);
  const result = calculatePrayerStreak(logs, withToday(logs));
  assert.equal(result.current, 2);
  assert.equal(result.longest, 3, 'longest streak retains the previous maximum');
}

{
  const logs = logsFrom('2026-01-01', [complete, complete, complete]);
  const result = calculatePrayerStreak(logs, '2026-01-04');
  assert.equal(result.current, 3, 'an unfinished today does not reset the previous streak');
  assert.equal(result.longest, 3);
  assert.equal(result.todayQualified, false);
  assert.equal(result.todayPrayersDone, 0);
  assert.equal(result.week.find((day) => day.date === '2026-01-04')?.status, 'today');
}

{
  const logs = logsFrom('2026-01-01', Array(7).fill(complete));
  const result = calculatePrayerStreak(logs, logs.at(-1)!.date);
  assert.equal(result.current, 7, 'a qualified today increments current streak in the response');
  assert.equal(result.longest, 7, 'a qualified today increments longest streak in the response');
  assert.equal(result.todayQualified, true);
  assert.equal(result.todayPrayersDone, 5);
  assert.equal(result.freezeBalance, 0, 'today is not finalized for freeze earning');
  assert.equal(result.week.find((day) => day.date === logs.at(-1)!.date)?.status, 'qualified');
}

{
  const logs = logsFrom('2026-02-04', [complete, missed, complete]);
  const result = calculatePrayerStreak(logs, '2026-02-07');
  assert.equal(result.week[0].date, '2026-02-02');
  assert.equal(result.week[0].status, 'missed', 'days before the first log date are missed');
  assert.equal(result.week[2].status, 'qualified');
}

{
  const monday = calculatePrayerStreak([], '2026-12-14');
  assert.deepEqual(monday.week.map(({ weekday }) => weekday), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.deepEqual(monday.week.map(({ date }) => date), [
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
  ]);
  assert.deepEqual(monday.week.map(({ status }) => status), [
    'today', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming',
  ]);

  const sunday = calculatePrayerStreak([], '2026-12-20');
  assert.deepEqual(sunday.week.map(({ date }) => date), [
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
  ]);
  assert.equal(sunday.week[6].weekday, 'Sun');

  const monthBoundary = calculatePrayerStreak([], '2026-11-01');
  assert.deepEqual(monthBoundary.week.map(({ date }) => date), [
    '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01',
  ]);
}

{
  const result = calculatePrayerStreak([], '2026-12-17');
  assert.equal(result.current, 0);
  assert.equal(result.longest, 0);
  assert.equal(result.freezeBalance, 0);
  assert.equal(result.todayPrayersDone, 0);
  assert.deepEqual(result.week.map(({ status }) => status), [
    'missed', 'missed', 'missed', 'today', 'upcoming', 'upcoming', 'upcoming',
  ]);
}

{
  const original = logsFrom('2026-01-01', [complete, complete, complete]);
  const edited = original.map((log, index) => index === 0 ? { ...log, ...missed } : log);
  const originalResult = calculatePrayerStreak(original, '2026-01-04');
  const editedResult = calculatePrayerStreak(edited, '2026-01-04');
  assert.equal(originalResult.current, 3);
  assert.equal(editedResult.current, 2, 'editing an old log immediately changes the recomputed result');
  assert.equal(editedResult.longest, 2);
  assert.equal(editedResult.historicalDays['2026-01-01'], 'missed');
}

{
  const logs = logsFrom('2026-01-01', [...Array(7).fill(complete), missed]);
  assert.deepEqual(
    calculatePrayerStreak(logs, withToday(logs)),
    calculatePrayerStreak(logs, withToday(logs)),
    'identical input produces identical results'
  );
}

{
  const today = '2026-12-17';
  const firstDate = addCalendarDays(today, -800);
  const logs = Array.from({ length: 800 }, (_, index) => ({
    date: addCalendarDays(firstDate, index),
    ...complete,
  }));
  const started = performance.now();
  const result = calculatePrayerStreak(logs, today);
  const elapsedMs = performance.now() - started;
  assert.equal(result.current, 800);
  assert.ok(elapsedMs < 50, `800-day history simulation took ${elapsedMs.toFixed(2)} ms`);
}

console.log('Prayer streak fixtures passed.');
