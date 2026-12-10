import assert from 'node:assert/strict';
import {
  getHrefAdhkarDoneGuardResult,
  isFaithScheduleTaskDone,
  mapScheduledTaskToFaithChanges,
  prepareFaithDailyLogUpdate,
  prepareScheduledTaskStatus,
  resolvePrayerOnTimeUntil,
} from '@/lib/faith/schedule-link';
import type { FaithDailyLogInput } from '@/lib/faith/daily-log';
import type { ScheduledTask } from '@/lib/types';

function task(title: string, values: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: title,
    time: '10:00',
    timeLabel: 'Task',
    province: 'faith',
    title,
    description: '',
    priority: 1,
    type: 'task',
    status: 'pending',
    originalTime: null,
    visibleAfter: '00:00',
    hideAfter: null,
    notifyAt: '10:00',
    ...values,
  };
}

function blankLog(): FaithDailyLogInput {
  return {
    date: '2026-11-29',
    fajr: false,
    dhuhr: false,
    asr: false,
    maghrib: false,
    isha: false,
    onTime: 0,
    morningAdhkar: false,
    eveningAdhkar: false,
    beforeSleepAdhkar: false,
    dhikrMinutes: 0,
    duaMinutes: 0,
    laIlaha: false,
    subhanallahi: false,
    quranPages: 0,
    tadabburMinutes: 0,
    tafseerDone: false,
    tajweedConfidence: 0,
    verseDone: false,
    islamicStudyMinutes: 0,
    surahMulk: false,
    surahKahf: false,
    gazeLowered: 0,
    haramFree: false,
  };
}

const mappings: Array<{
  task: ScheduledTask;
  expected: ReturnType<typeof mapScheduledTaskToFaithChanges>;
}> = [
  { task: task('Pray Fajr', { type: 'prayer' }), expected: { fajr: true } },
  { task: task('Pray Dhuhr', { kind: 'prayer' }), expected: { dhuhr: true } },
  { task: task('Pray Asr', { type: 'prayer' }), expected: { asr: true } },
  { task: task('Pray Maghrib', { kind: 'prayer' }), expected: { maghrib: true } },
  { task: task('Pray Isha', { type: 'prayer' }), expected: { isha: true } },
  {
    task: task('La ilaha illallah x100 + Subhanallahi x100'),
    expected: { laIlaha: true, subhanallahi: true },
  },
  { task: task('Surah Al-Mulk'), expected: { surahMulk: true } },
  { task: task('Surah Al-Kahf'), expected: { surahKahf: true } },
  { task: task('Daily verse memorization'), expected: { verseDone: true } },
  {
    task: task('Raku session (tafseer + tajweed + vocab)'),
    expected: { tafseerDone: true },
  },
  {
    task: task('Islamic study', { plannedMinutes: 35 }),
    expected: { islamicStudyMinutes: 35 },
  },
  { task: task('Morning adhkar'), expected: null },
  { task: task('Evening adhkar'), expected: null },
  { task: task('Before-sleep adhkar'), expected: null },
  { task: task('Unlinked reflection'), expected: null },
];

for (const mapping of mappings) {
  assert.deepEqual(mapScheduledTaskToFaithChanges(mapping.task), mapping.expected);
  console.log(`PASS mapping: ${mapping.task.title}`);
}

const prayerTimes = {
  fajr: '05:20',
  dhuhr: '12:00',
  asr: '15:30',
  maghrib: '18:00',
  isha: '19:30',
};
const adjustedPrayerTimes = {
  ...prayerTimes,
  fajr: '06:11',
  dhuhr: '12:10',
  asr: '15:40',
  maghrib: '18:10',
  isha: '19:40',
};
const prayerCases = [
  { name: 'Fajr', start: '05:20', inside: '06:39', outside: '06:40' },
  { name: 'Dhuhr', start: '12:00', inside: '15:29', outside: '15:30' },
  { name: 'Asr', start: '15:30', inside: '17:59', outside: '18:00' },
  { name: 'Maghrib', start: '18:00', inside: '19:29', outside: '19:30' },
  { name: 'Isha', start: '19:30', inside: '23:58', outside: '23:59' },
] as const;
function atTime(value: string): Date {
  const [hour, minute] = value.split(':').map(Number);
  return new Date(2026, 10, 29, hour, minute);
}
for (const item of prayerCases) {
  const prayer = task(`Pray ${item.name}`, {
    type: 'prayer',
    kind: 'prayer',
    time: adjustedPrayerTimes[item.name.toLowerCase() as keyof typeof adjustedPrayerTimes],
    onTimeUntil: '23:59',
  });
  assert.equal(resolvePrayerOnTimeUntil(item.name, prayerTimes), item.name === 'Fajr' ? '06:40' :
    item.name === 'Dhuhr' ? prayerTimes.asr :
      item.name === 'Asr' ? prayerTimes.maghrib :
        item.name === 'Maghrib' ? prayerTimes.isha : '23:59');
  const inside = prepareScheduledTaskStatus(prayer, 'done', atTime(item.inside), false, prayerTimes);
  const outside = prepareScheduledTaskStatus(prayer, 'done', atTime(item.outside), false, prayerTimes);
  assert.equal(inside.onTimeCounted, true, `${item.name} just inside its on-time window counts`);
  assert.equal(outside.onTimeCounted, undefined, `${item.name} at its cutoff does not count`);
  assert.equal(inside.onTimeUntil, item.name === 'Fajr' ? '06:40' :
    item.name === 'Dhuhr' ? prayerTimes.asr :
      item.name === 'Asr' ? prayerTimes.maghrib :
        item.name === 'Maghrib' ? prayerTimes.isha : '23:59');
  console.log(`PASS on_time window: ${item.name}`);
}
assert.equal(
  resolvePrayerOnTimeUntil('Fajr', prayerTimes),
  '06:40',
  'Fajr on-time cutoff follows the calculated prayer time'
);
assert.equal(
  resolvePrayerOnTimeUntil('Dhuhr', prayerTimes),
  '15:30',
  'Dhuhr on-time cutoff follows calculated Asr'
);
console.log('PASS on_time cutoffs use calculated prayer times');

const prayer = task('Pray Fajr', {
  type: 'prayer',
  kind: 'prayer',
  time: adjustedPrayerTimes.fajr,
  onTimeUntil: '07:31',
});
const insideWindow = prepareScheduledTaskStatus(prayer, 'done', atTime('06:39'), false, prayerTimes);
const outsideWindow = prepareScheduledTaskStatus(prayer, 'done', atTime('06:40'), false, prayerTimes);
assert.equal(insideWindow.onTimeCounted, true);
assert.equal(outsideWindow.onTimeCounted, undefined);
assert.equal(insideWindow.onTimeUntil, '06:40', 'stale adjusted cutoff is recomputed');

const prayerLog = blankLog();
prayerLog.onTime = 2;
const completedPrayer = prepareFaithDailyLogUpdate(
  prayer,
  insideWindow,
  prayerLog,
  'done'
);
assert.equal(completedPrayer.input.fajr, true);
assert.equal(completedPrayer.input.onTime, 3);

const duplicateDoneTask = prepareScheduledTaskStatus(
  completedPrayer.task,
  'done',
  atTime('06:39'),
  false,
  prayerTimes
);
const duplicateDone = prepareFaithDailyLogUpdate(
  completedPrayer.task,
  duplicateDoneTask,
  completedPrayer.input,
  'done'
);
assert.equal(duplicateDone.input.onTime, 3);
console.log('PASS double tick is idempotent');

const pendingPrayer = prepareScheduledTaskStatus(
  completedPrayer.task,
  'pending',
  atTime('06:41'),
  true,
  prayerTimes
);
assert.equal(pendingPrayer.onTimeUntil, '06:40', 'undo preserves the recomputed prayer cutoff');
const undonePrayer = prepareFaithDailyLogUpdate(
  completedPrayer.task,
  pendingPrayer,
  duplicateDone.input,
  'pending'
);
assert.equal(undonePrayer.input.fajr, false);
assert.equal(undonePrayer.input.onTime, 2);
const repeatedUndo = prepareFaithDailyLogUpdate(
  pendingPrayer,
  pendingPrayer,
  undonePrayer.input,
  'pending'
);
assert.equal(repeatedUndo.shouldSync, false);
assert.equal(repeatedUndo.input.onTime, 2);
console.log('PASS undo reverses flags and on_time exactly once');

const faithOnlyPrayer = task('Pray Fajr', {
  type: 'prayer',
  time: '05:20',
  onTimeUntil: '06:40',
});
const faithOnlyLog = blankLog();
faithOnlyLog.fajr = true;
assert.equal(isFaithScheduleTaskDone(faithOnlyPrayer, faithOnlyLog), true);
const faithOnlyPending = prepareScheduledTaskStatus(
  faithOnlyPrayer,
  'pending',
  atTime('07:00'),
  true
);
const faithOnlyUndo = prepareFaithDailyLogUpdate(
  faithOnlyPrayer,
  faithOnlyPending,
  faithOnlyLog,
  'pending',
  true
);
assert.equal(faithOnlyUndo.input.fajr, false);
assert.equal(faithOnlyUndo.shouldSync, true);
console.log('PASS a Faith-only completion can be undone from the schedule');

const skippedFaithLog = blankLog();
skippedFaithLog.surahMulk = true;
const doneMulk = task('Surah Al-Mulk', {
  status: 'done',
  faithSyncPrevious: { surahMulk: false },
});
const skippedMulk = prepareScheduledTaskStatus(doneMulk, 'skipped', atTime('12:00'), true);
const reversedSkippedMulk = prepareFaithDailyLogUpdate(
  doneMulk,
  skippedMulk,
  skippedFaithLog,
  'skipped',
  true
);
assert.equal(skippedMulk.status, 'skipped');
assert.equal(reversedSkippedMulk.input.surahMulk, false);
const secondUndo = prepareFaithDailyLogUpdate(
  skippedMulk,
  prepareScheduledTaskStatus(skippedMulk, 'pending', atTime('12:01'), false),
  reversedSkippedMulk.input,
  'pending',
  false
);
assert.equal(secondUndo.shouldSync, false);
assert.equal(secondUndo.input.surahMulk, false);
console.log('PASS done to skipped reverses flags; repeated undo is idempotent');

const study = task('Islamic study', { plannedMinutes: 30 });
const studyLog = blankLog();
studyLog.islamicStudyMinutes = 10;
const completedStudyTask = prepareScheduledTaskStatus(
  study,
  'done',
  new Date(2026, 10, 29, 12, 0)
);
const completedStudy = prepareFaithDailyLogUpdate(study, completedStudyTask, studyLog, 'done');
assert.equal(completedStudy.input.islamicStudyMinutes, 30);
const duplicateStudy = prepareFaithDailyLogUpdate(
  completedStudy.task,
  prepareScheduledTaskStatus(completedStudy.task, 'done', new Date(2026, 10, 29, 12, 1)),
  completedStudy.input,
  'done'
);
assert.equal(duplicateStudy.input.islamicStudyMinutes, 30);
const undoneStudy = prepareFaithDailyLogUpdate(
  completedStudy.task,
  prepareScheduledTaskStatus(completedStudy.task, 'pending', new Date(2026, 10, 29, 12, 2)),
  duplicateStudy.input,
  'pending'
);
assert.equal(undoneStudy.input.islamicStudyMinutes, 10);
const overlayStudyLog = blankLog();
overlayStudyLog.islamicStudyMinutes = 30;
const overlayStudyTask = task('Islamic study', { plannedMinutes: 30 });
assert.equal(isFaithScheduleTaskDone(overlayStudyTask, overlayStudyLog), true);
const undoOverlayStudy = prepareFaithDailyLogUpdate(
  overlayStudyTask,
  prepareScheduledTaskStatus(overlayStudyTask, 'pending', atTime('12:02'), true),
  overlayStudyLog,
  'pending',
  true
);
assert.equal(undoOverlayStudy.input.islamicStudyMinutes, 0);
console.log('PASS study minutes use max and undo restores the prior value');

const completedMulk = task('Surah Al-Mulk');
const faithLog = blankLog();
faithLog.surahMulk = true;
assert.equal(isFaithScheduleTaskDone(completedMulk, faithLog), true);
faithLog.surahMulk = false;
assert.equal(isFaithScheduleTaskDone(completedMulk, faithLog), false);
const completedDhikr = task('La ilaha illallah x100 + Subhanallahi x100');
faithLog.laIlaha = true;
faithLog.subhanallahi = false;
assert.equal(isFaithScheduleTaskDone(completedDhikr, faithLog), false);
faithLog.subhanallahi = true;
assert.equal(isFaithScheduleTaskDone(completedDhikr, faithLog), true);
console.log('PASS Faith read overlay marks linked items done only when all mapped flags are true');

for (const [title, flag] of [
  ['Morning adhkar', 'morningAdhkar'],
  ['Evening adhkar', 'eveningAdhkar'],
  ['Before-sleep adhkar', 'beforeSleepAdhkar'],
] as const) {
  const adhkarTask = task(title, { href: '/faith/dhikr' });
  const adhkarLog = blankLog();
  assert.equal(getHrefAdhkarDoneGuardResult(adhkarTask, 'done', adhkarLog), 'reject');
  const doneTask = prepareScheduledTaskStatus(adhkarTask, 'done', atTime('12:00'));
  const doneSync = prepareFaithDailyLogUpdate(adhkarTask, doneTask, adhkarLog, 'done');
  assert.equal(doneSync.shouldSync, false, `${title} is not ticked as a whole`);
  assert.equal(doneSync.input[flag], false, `${title} flag is controlled by Dhikr parts`);
  assert.equal(getHrefAdhkarDoneGuardResult(adhkarTask, 'skipped', adhkarLog), 'continue');
  assert.equal(getHrefAdhkarDoneGuardResult(adhkarTask, 'pending', adhkarLog), 'continue');
  adhkarLog[flag] = true;
  assert.equal(getHrefAdhkarDoneGuardResult(adhkarTask, 'done', adhkarLog), 'noop');
  assert.equal(isFaithScheduleTaskDone(adhkarTask, adhkarLog), true);
  assert.equal(adhkarTask.href, '/faith/dhikr');
}
console.log('PASS adhkar Done does not change Faith flags; completed Dhikr flags overlay as done');
