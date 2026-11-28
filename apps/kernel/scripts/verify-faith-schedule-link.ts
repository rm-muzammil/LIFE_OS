import assert from 'node:assert/strict';
import {
  isFaithScheduleTaskDone,
  mapScheduledTaskToFaithChanges,
  prepareFaithDailyLogUpdate,
  prepareScheduledTaskStatus,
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
  { task: task('Morning adhkar'), expected: { morningAdhkar: true } },
  { task: task('Evening adhkar'), expected: { eveningAdhkar: true } },
  { task: task('Before-sleep adhkar'), expected: { beforeSleepAdhkar: true } },
  { task: task('Unlinked reflection'), expected: null },
];

for (const mapping of mappings) {
  assert.deepEqual(mapScheduledTaskToFaithChanges(mapping.task), mapping.expected);
  console.log(`PASS mapping: ${mapping.task.title}`);
}

const prayer = task('Pray Fajr', {
  type: 'prayer',
  kind: 'prayer',
  hideAfter: '12:00',
});
const insideWindow = prepareScheduledTaskStatus(prayer, 'done', new Date(2026, 10, 29, 11, 59));
const outsideWindow = prepareScheduledTaskStatus(prayer, 'done', new Date(2026, 10, 29, 12, 0));
assert.equal(insideWindow.onTimeCounted, true);
assert.equal(outsideWindow.onTimeCounted, undefined);
console.log('PASS on_time counts only before hideAfter');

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
  new Date(2026, 10, 29, 11, 59)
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
  new Date(2026, 10, 29, 12, 1)
);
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
