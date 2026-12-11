import assert from 'node:assert/strict';
import {
  arePlannerRoadmapSessionsDone,
  adhkarHintsForFlags,
  applyRoadmapScheduleSync,
  hasLegacyAiPrayerDuplicate,
  makeFlexibleCandidates,
  mergePlannerScheduleTasks,
  preparePlannerSchedule,
  preferredWindowForHintLabel,
  type PlannerAdapterDependencies,
} from '@/lib/planner/adapter';
import { buildPlannerPlan, type PlannerEngineInput } from '@/lib/planner/engine';
import { DEFAULT_PLANNER_SETTINGS, type PlannerCommitmentRow, type PlannerTrackRow, type PrayerTimes } from '@/lib/planner/types';
import type { Province } from '@/db/schema';
import { weekdayForDate } from '@/lib/planner/time';
import { todayPKT } from '@/lib/time';
import type { ScheduledTask } from '@/lib/types';

const date = todayPKT();
const now = '09:30';
const prayers: PrayerTimes = {
  fajr: '05:20',
  dhuhr: '13:00',
  asr: '16:45',
  maghrib: '19:30',
  isha: '21:00',
};
const settings = {
  ...DEFAULT_PLANNER_SETTINGS,
  userId: 'fixture-user',
  engineEnabled: true,
  wakeTime: '05:00',
  sleepTime: '23:00',
  minSessionMinutes: 25,
  slackPercent: 0,
  stretchEnabled: false,
};

const hintWindows = [
  ['Surah Al-Mulk', 'night'],
  ['Log calories / protein target', 'night'],
  ['Character ratings', 'night'],
  ['Raku session (tafseer + tajweed + vocab)', 'morning'],
  ['Daily verse memorization', 'morning'],
  ['Islamic study', 'morning'],
  ['Deep work block', 'morning'],
  ['Complete work tasks', 'morning'],
  ['Professional development', 'afternoon'],
  ['Workout session', 'afternoon'],
  ['Hadith reflection', 'evening'],
  ['Weekly review', 'evening'],
  ['Log income/expense transactions', 'evening'],
  ['Check goal progress', 'evening'],
  ['Call parents', 'evening'],
  ['La ilaha illallah x100 + Subhanallahi x100', 'any'],
  ['Surah Al-Kahf', 'any'],
  ['Morning adhkar', 'morning'],
  ['Evening adhkar', 'afternoon'],
  ['Before-sleep adhkar', 'night'],
] as const;
for (const [label, expectedWindow] of hintWindows) {
  assert.equal(preferredWindowForHintLabel(label), expectedWindow, `${label} preferred window`);
}
const originalWarn = console.warn;
let unknownHintWarnings = 0;
console.warn = () => { unknownHintWarnings += 1; };
try {
  assert.equal(preferredWindowForHintLabel('Unrecognized hint'), 'any');
} finally {
  console.warn = originalWarn;
}
assert.equal(unknownHintWarnings, 1, 'unknown labels use any and log a warning');
console.log('PASS hint labels map to preferred windows and unknown labels fall back to any with a warning');

assert.deepEqual(
  adhkarHintsForFlags(null).map(({ label, reason }) => [label, reason]),
  [
    ['Morning adhkar', 'Count each part in Faith > Dhikr'],
    ['Evening adhkar', 'Count each part in Faith > Dhikr'],
    ['Before-sleep adhkar', 'Count each part in Faith > Dhikr'],
  ]
);
assert.deepEqual(
  adhkarHintsForFlags({
    morningAdhkar: true,
    eveningAdhkar: false,
    beforeSleepAdhkar: true,
  }).map(({ label }) => label),
  ['Evening adhkar']
);
console.log('PASS adhkar hints are generated only for false Faith log flags');
const faithMorningCandidate = makeFlexibleCandidates(
  [{ province: 'faith', label: 'Daily verse memorization', reason: 'not done' }],
  25,
  { fajrEndMinute: 340 }
).candidates[0];
assert.equal(faithMorningCandidate.preferredWindow, 'morning');
assert.equal(faithMorningCandidate.preferredStartMinute, 340);
const adhkarCandidates = makeFlexibleCandidates(
  [
    { province: 'faith', label: 'Morning adhkar', reason: 'Count each part in Faith > Dhikr' },
    { province: 'faith', label: 'Evening adhkar', reason: 'Count each part in Faith > Dhikr' },
    { province: 'faith', label: 'Before-sleep adhkar', reason: 'Count each part in Faith > Dhikr' },
    { province: 'faith', label: 'Surah Al-Mulk', reason: 'Read the surah' },
  ],
  25,
  {
    fajrEndMinute: 340,
    dhuhrStartMinute: 770,
    asrStartMinute: 995,
    maghribStartMinute: 1160,
    ishaEndMinute: 1280,
    sleepMinute: 1380,
  }
).candidates;
assert.deepEqual(
  adhkarCandidates.map(({ title, earliestStart, latestEnd }) => [title, earliestStart, latestEnd]),
  [
    ['Morning adhkar', 340, 770],
    ['Evening adhkar', 995, 1160],
    ['Before-sleep adhkar', 1280, 1380],
    ['Surah Al-Mulk', 1280, undefined],
  ]
);
assert.equal(
  makeFlexibleCandidates(
    [{ province: 'work', label: 'Deep work block', reason: 'not logged' }],
    25,
    { fajrEndMinute: 340 }
  ).candidates[0].preferredStartMinute,
  undefined
);
console.log('PASS flexible hints use hard prayer-anchored adhkar and Surah Al-Mulk windows');
console.log('PASS only Faith morning hints receive the Fajr-block preferred start boundary');

function scheduledTask(overrides: Partial<ScheduledTask> & Pick<ScheduledTask, 'id' | 'time' | 'title'>): ScheduledTask {
  return {
    timeLabel: 'Planned',
    province: 'personal',
    description: '',
    priority: 2,
    type: 'task',
    status: 'pending',
    originalTime: null,
    visibleAfter: overrides.time,
    hideAfter: null,
    notifyAt: overrides.time,
    ...overrides,
  };
}

function dependencies(
  existing: ScheduledTask[] = [],
  overrides: Partial<PlannerAdapterDependencies> = {}
): PlannerAdapterDependencies {
  return {
    async getExistingTasks() { return existing; },
    async listCommitments() { return []; },
    async listCommitmentExceptions() { return []; },
    async listTracks() { return []; },
    async listDueRoadmapTasks() { return []; },
    async listProvinceRows() { return []; },
    async getFaithAdhkarFlags() { return null; },
    async listScheduleHistory() { return []; },
    async getPrayerTimes() { return prayers; },
    ...overrides,
  };
}

function timeOrder(tasks: ScheduledTask[]): string[] {
  return tasks.map((task) => task.startTime ?? task.time);
}

function timeMinute(time: string): number {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

async function main() {
const commitment: PlannerCommitmentRow = {
  id: 'commitment-id',
  userId: 'fixture-user',
  importBatchId: null,
  title: 'Lecture',
  kind: 'lecture',
  weekday: weekdayForDate(date),
  date: null,
  startTime: '11:00',
  endTime: '11:30',
  bufferBeforeMinutes: 15,
  bufferAfterMinutes: 15,
  validFrom: null,
  validTo: null,
  location: null,
  notes: null,
  active: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const track: PlannerTrackRow = {
  id: 'track-id',
  userId: 'fixture-user',
  title: 'Arabic',
  domain: 'learning',
  weeklyTargetMinutes: 300,
  minSessionMinutes: 25,
  maxSessionMinutes: 45,
  maxPerDayMinutes: 45,
  preferredWindow: 'any',
  allowedWeekdays: 127,
  priority: 'medium',
  active: true,
  goalId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const emptyDayDependencies = dependencies([], {
  async listCommitments() { return [commitment]; },
  async listTracks() { return [track]; },
});
const emptyDay = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  emptyDayDependencies
);
assert.equal(emptyDay.confirmationRequired, false);
assert.equal(emptyDay.prayerSource, 'default');
assert.equal(emptyDay.degraded, false);
const prayerItems = (emptyDay.tasks ?? []).filter((task) => task.kind === 'prayer');
assert.equal(prayerItems.length, 5);
assert.deepEqual(
  prayerItems.map((task) => [
    task.title,
    task.time,
    task.timeLabel,
    task.province,
    task.type,
    task.status,
    task.originalTime,
    task.visibleAfter,
    task.hideAfter,
    task.notifyAt,
    task.kind,
    task.source,
    task.startTime,
    task.endTime,
  ]),
  [
    ['Pray Fajr', '05:20', 'Fajr', 'faith', 'prayer', 'pending', null, '05:20', '13:00', '05:20', 'prayer', 'planner', '05:20', '05:40'],
    ['Pray Dhuhr', '13:00', 'Dhuhr', 'faith', 'prayer', 'pending', null, '13:00', '16:45', '13:00', 'prayer', 'planner', '13:00', '13:20'],
    ['Pray Asr', '16:45', 'Asr', 'faith', 'prayer', 'pending', null, '16:45', '19:30', '16:45', 'prayer', 'planner', '16:45', '17:05'],
    ['Pray Maghrib', '19:30', 'Maghrib', 'faith', 'prayer', 'pending', null, '19:30', '21:00', '19:30', 'prayer', 'planner', '19:30', '19:50'],
    ['Pray Isha', '21:00', 'Isha', 'faith', 'prayer', 'pending', null, '21:00', '23:59', '21:00', 'prayer', 'planner', '21:00', '21:20'],
  ]
);
assert.ok(emptyDay.tasks?.some((task) => task.kind === 'commitment' && task.locked));
assert.ok(emptyDay.tasks?.some((task) => task.kind === 'track' && task.trackId === 'track-id'));
assert.deepEqual(
  emptyDay.tasks?.filter((task) => task.title.endsWith('adhkar')).map((task) => task.title).sort(),
  ['Before-sleep adhkar', 'Evening adhkar', 'Morning adhkar']
);
const adhkarTasks = emptyDay.tasks?.filter((task) => task.title.endsWith('adhkar')) ?? [];
assert.deepEqual(
  adhkarTasks.map((task) => [task.title, task.href, task.description]),
  [
    ['Morning adhkar', '/faith/dhikr/morning', 'Count each part in Faith > Dhikr'],
    ['Evening adhkar', '/faith/dhikr/evening', 'Count each part in Faith > Dhikr'],
    ['Before-sleep adhkar', '/faith/dhikr/sleep', 'Count each part in Faith > Dhikr'],
  ]
);
const adhkarByTitle = new Map(adhkarTasks.map((task) => [task.title, task]));
assert.ok(timeMinute(adhkarByTitle.get('Morning adhkar')!.startTime!) >= 340);
assert.ok(timeMinute(adhkarByTitle.get('Morning adhkar')!.endTime!) <= 770);
assert.ok(timeMinute(adhkarByTitle.get('Evening adhkar')!.startTime!) >= 995);
assert.ok(timeMinute(adhkarByTitle.get('Evening adhkar')!.endTime!) <= 1160);
assert.ok(timeMinute(adhkarByTitle.get('Before-sleep adhkar')!.startTime!) >= 1280);
assert.ok(timeMinute(adhkarByTitle.get('Before-sleep adhkar')!.endTime!) <= 1380);
const repeatedEmptyDay = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  emptyDayDependencies
);
assert.deepEqual(repeatedEmptyDay.tasks, emptyDay.tasks, 'adhkar placement is deterministic');
assert.deepEqual(timeOrder(emptyDay.tasks ?? []), [...timeOrder(emptyDay.tasks ?? [])].sort());
console.log('PASS full-day plan with no pre-existing items has the exact five legacy-shaped prayer entries');

const unavailablePlan = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  dependencies([], {
    async getPrayerTimes() {
      return { ...prayers, source: 'default', lookupSource: 'default', degraded: true };
    },
  })
);
assert.deepEqual(unavailablePlan, {
  error: 'prayer-times-unavailable',
  tasks: null,
  confirmationRequired: false,
  prayerSource: 'default',
  degraded: true,
});

for (const prayerSource of ['manual', 'cache'] as const) {
  const degradedFallbackPlan = await preparePlannerSchedule(
    { userId: 'fixture-user', date, mode: 'full', now, settings },
    dependencies([], {
      async getPrayerTimes() {
        return {
          ...prayers,
          source: prayerSource === 'cache' ? 'auto' : 'manual',
          lookupSource: prayerSource,
          degraded: true,
        };
      },
    })
  );
  assert.notEqual(degradedFallbackPlan.tasks, null);
  assert.equal(degradedFallbackPlan.prayerSource, prayerSource);
  assert.equal(degradedFallbackPlan.degraded, true);
}
console.log('PASS degraded default blocks planner output while manual/cache fallback sources remain usable');

const editedCommitment = { ...commitment, startTime: '12:00', endTime: '12:30' };
const editedCommitmentPlan = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  dependencies(emptyDay.tasks ?? [], {
    async listCommitments() { return [editedCommitment]; },
  })
);
const replannedCommitments = (editedCommitmentPlan.tasks ?? []).filter(
  (task) => task.kind === 'commitment'
);
assert.equal(replannedCommitments.length, 1);
assert.equal(replannedCommitments[0].startTime, '12:00');
assert.equal(replannedCommitments[0].endTime, '12:30');
const deletedCommitmentPlan = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  dependencies(emptyDay.tasks ?? [])
);
assert.equal(
  (deletedCommitmentPlan.tasks ?? []).some((task) => task.kind === 'commitment'),
  false
);
console.log('PASS replan updates edited commitment times and removes deleted commitments');

const doneFajr = {
  ...prayerItems[0],
  status: 'done' as const,
};
const changedPrayers = { ...prayers, fajr: '05:45' };
const changedPrayerPlan = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  dependencies([doneFajr], {
    async getPrayerTimes() { return changedPrayers; },
  })
);
const replannedFajr = (changedPrayerPlan.tasks ?? []).filter(
  (task) => task.kind === 'prayer' && task.title === 'Pray Fajr'
);
assert.equal(replannedFajr.length, 1);
assert.equal(replannedFajr[0].status, 'done');
assert.equal(replannedFajr[0].time, '05:20');
assert.equal(replannedFajr[0].id, `planner-${date}-prayer-fajr`);
assert.equal(
  (changedPrayerPlan.tasks ?? []).find((task) => task.title === 'Pray Dhuhr')?.id,
  `planner-${date}-prayer-dhuhr`
);
console.log('PASS changed prayer times do not duplicate an already-done prayer');

const aiPrayer = scheduledTask({
  id: 'legacy-fajr',
  time: '05:35',
  title: '  pray fajr ',
  type: 'prayer',
  province: 'faith',
});
const legacyAiTask = scheduledTask({
  id: 'legacy-ai-task',
  time: '10:00',
  title: 'Legacy AI task',
});
const preservedDone = scheduledTask({
  id: 'already-done',
  time: '11:00',
  title: 'Done item',
  status: 'done',
  source: 'ai',
});
const confirmationDeps = dependencies([aiPrayer, legacyAiTask, preservedDone]);
const confirmation = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'full', now, settings },
  confirmationDeps
);
assert.equal(confirmation.confirmationRequired, true);
assert.equal(confirmation.tasks, null);
const accepted = await preparePlannerSchedule(
  {
    userId: 'fixture-user',
    date,
    mode: 'full',
    now,
    settings,
    confirmedReplaceAi: true,
  },
  confirmationDeps
);
assert.equal(accepted.confirmationRequired, false);
assert.ok(accepted.tasks?.some((task) => task.id === 'already-done'));
assert.ok(!accepted.tasks?.some((task) => task.id === 'legacy-fajr'));
assert.ok(!accepted.tasks?.some((task) => task.id === 'legacy-ai-task'));
console.log('PASS today pending AI prayer requires confirmation; accepted replacement preserves done AI item');
assert.equal(hasLegacyAiPrayerDuplicate([
  scheduledTask({ id: 'boundary-60', time: '06:20', title: 'Pray Fajr', type: 'prayer', province: 'faith' }),
], prayers), true);
assert.equal(hasLegacyAiPrayerDuplicate([
  scheduledTask({ id: 'boundary-61', time: '06:21', title: 'Pray Fajr', type: 'prayer', province: 'faith' }),
], prayers), false);
console.log('PASS duplicate prayer matching includes 60 minutes and excludes 61 minutes');

const protectedExisting = [
  scheduledTask({ id: 'done-planner', time: '08:00', title: 'Done planner', startTime: '08:00', source: 'planner', status: 'done' }),
  scheduledTask({ id: 'past-planner', time: '08:30', title: 'Past planner', startTime: '08:30', source: 'planner' }),
  scheduledTask({ id: 'replace-planner', time: '10:00', title: 'Replace planner', startTime: '10:00', source: 'planner' }),
  scheduledTask({ id: 'locked-planner', time: '10:30', title: 'Locked planner', startTime: '10:30', source: 'planner', locked: true, kind: 'roadmap' }),
  scheduledTask({ id: 'manual-item', time: '11:00', title: 'Manual item', source: 'manual' }),
  scheduledTask({ id: 'ai-item', time: '12:00', title: 'AI item', source: 'ai' }),
];
const fromNow = await preparePlannerSchedule(
  { userId: 'fixture-user', date, mode: 'from-now', now, settings },
  dependencies(protectedExisting)
);
const fromNowIds = new Set((fromNow.tasks ?? []).map((task) => task.id));
for (const id of ['done-planner', 'locked-planner', 'manual-item', 'ai-item']) {
  assert.ok(fromNowIds.has(id), `${id} must be preserved`);
}
assert.ok(!fromNowIds.has('past-planner'), 'overdue pending planner items are replaced too');
assert.ok(!fromNowIds.has('replace-planner'));
console.log('PASS from-now replan replaces all pending planner items and preserves protected items');

const linked = scheduledTask({
  id: 'linked-roadmap',
  time: '10:00',
  title: 'Linked',
  source: 'planner',
  roadmapTaskId: 'roadmap-id',
});
const linkedDone = { ...linked, id: 'linked-done', status: 'done' as const };
const unrelated = { ...linked, id: 'unrelated', roadmapTaskId: 'other-roadmap' };
const splitPending = { ...linked, id: 'linked-second', status: 'pending' as const };
assert.equal(
  arePlannerRoadmapSessionsDone([{ ...linked, status: 'done' }, splitPending], 'roadmap-id'),
  false
);
assert.equal(
  arePlannerRoadmapSessionsDone(
    [{ ...linked, status: 'done' }, { ...splitPending, status: 'done' }],
    'roadmap-id'
  ),
  true
);
assert.equal(
  arePlannerRoadmapSessionsDone(
    [{ ...linked, status: 'done' }, { ...splitPending, status: 'skipped' }],
    'roadmap-id'
  ),
  false
);
assert.equal(arePlannerRoadmapSessionsDone([linkedDone], 'roadmap-id'), true);
console.log('PASS roadmap completes only after all linked planner sessions are done');
const reversedDone = applyRoadmapScheduleSync([linked, linkedDone, unrelated], 'roadmap-id', 'done');
assert.equal(reversedDone.find((task) => task.id === 'linked-roadmap')?.status, 'done');
assert.equal(reversedDone.find((task) => task.id === 'linked-done')?.status, 'done');
assert.equal(reversedDone.find((task) => task.id === 'unrelated')?.status, 'pending');
assert.equal(applyRoadmapScheduleSync([linked], 'roadmap-id', 'skipped')[0].status, 'skipped');
assert.deepEqual(applyRoadmapScheduleSync([linked, unrelated], 'roadmap-id', 'deleted'), [unrelated]);
console.log('PASS roadmap reverse-sync pure transformations for done, skipped, and deleted');

const mergeInput = [
  scheduledTask({ id: 'done', time: '08:00', title: 'Done', startTime: '08:00', source: 'planner', status: 'done' }),
  scheduledTask({ id: 'replace', time: '10:00', title: 'Replace', startTime: '10:00', source: 'planner' }),
  scheduledTask({ id: 'locked', time: '11:00', title: 'Locked', startTime: '11:00', source: 'planner', locked: true }),
  scheduledTask({ id: 'ai', time: '12:00', title: 'AI', source: 'ai' }),
  scheduledTask({ id: 'manual', time: '13:00', title: 'Manual', source: 'manual' }),
];
const merged = mergePlannerScheduleTasks({
  existing: mergeInput,
  planned: [scheduledTask({ id: 'new', time: '10:15', title: 'New', startTime: '10:15', source: 'planner' })],
  mode: 'from-now',
});
assert.deepEqual(merged.map((task) => task.id), ['done', 'new', 'locked', 'ai', 'manual']);
assert.deepEqual(timeOrder(merged), ['08:00', '10:15', '11:00', '12:00', '13:00']);
console.log('PASS merge keeps protected items, re-plans pending items, and sorts by time');

const overdueHint = scheduledTask({
  id: 'overdue-islamic-study',
  time: '15:11',
  startTime: '15:11',
  endTime: '15:26',
  title: 'Islamic study',
  source: 'planner',
  kind: 'flexible',
});
const firstReplan = mergePlannerScheduleTasks({
  existing: [overdueHint],
  planned: [scheduledTask({
    id: 'islamic-study-1600',
    time: '16:00',
    startTime: '16:00',
    endTime: '16:15',
    title: 'Islamic study',
    source: 'planner',
    kind: 'flexible',
  })],
  mode: 'from-now',
});
assert.equal(firstReplan.length, 1);
assert.equal(firstReplan[0].id, 'islamic-study-1600');
assert.equal(firstReplan[0].startTime, '16:00');
const secondReplanPlanned = [scheduledTask({
  id: 'islamic-study-2055',
  time: '20:55',
  startTime: '20:55',
  endTime: '21:10',
  title: 'Islamic study',
  source: 'planner',
  kind: 'flexible',
})];
const secondReplan = mergePlannerScheduleTasks({
  existing: firstReplan,
  planned: secondReplanPlanned,
  mode: 'from-now',
});
assert.equal(secondReplan.length, 1);
assert.equal(secondReplan[0].id, 'islamic-study-2055');
assert.equal(secondReplan[0].startTime, '20:55');
assert.deepEqual(
  secondReplan,
  mergePlannerScheduleTasks({
    existing: firstReplan,
    planned: secondReplanPlanned,
    mode: 'from-now',
  })
);
console.log('PASS repeated from-now replans move overdue hints without duplicate titles and are deterministic');

const inProgressReplan = mergePlannerScheduleTasks({
  existing: [scheduledTask({
    id: 'in-progress',
    time: '15:00',
    startTime: '15:00',
    endTime: '15:45',
    title: 'La ilaha illallah x100 + Subhanallahi x100',
    source: 'planner',
    kind: 'flexible',
  })],
  planned: [scheduledTask({
    id: 'dhikr-new-slot',
    time: '16:00',
    startTime: '16:00',
    endTime: '16:10',
    title: 'La ilaha illallah x100 + Subhanallahi x100',
    source: 'planner',
    kind: 'flexible',
  })],
  mode: 'from-now',
});
assert.equal(inProgressReplan.length, 1);
assert.equal(inProgressReplan[0].id, 'dhikr-new-slot');
console.log('PASS a pending item in progress is re-planned without duplication');

const protectedHintStatuses = (['done', 'skipped', 'missed', 'rescheduled'] as const).map((status) =>
  scheduledTask({
    id: `protected-${status}`,
    time: '08:00',
    title: 'Islamic   study',
    startTime: '08:00',
    source: 'planner',
    kind: 'flexible',
    status,
  })
);
const protectedHintsMerged = mergePlannerScheduleTasks({
  existing: protectedHintStatuses,
  planned: [scheduledTask({
    id: 'would-duplicate-hint',
    time: '18:00',
    startTime: '18:00',
    title: ' islamic study ',
    source: 'planner',
    kind: 'flexible',
  })],
  mode: 'from-now',
});
assert.deepEqual(protectedHintsMerged, protectedHintStatuses);
console.log('PASS done, skipped, missed, and rescheduled hints are kept and suppress title duplicates');

const prayerReplan = mergePlannerScheduleTasks({
  existing: [
    scheduledTask({
      id: 'pending-past-fajr',
      time: '05:20',
      startTime: '05:20',
      title: 'Pray Fajr',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
    }),
    scheduledTask({
      id: 'missed-dhuhr',
      time: '13:00',
      startTime: '13:00',
      title: 'Pray Dhuhr',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
      status: 'missed',
    }),
  ],
  planned: [
    scheduledTask({
      id: 'new-fajr',
      time: '05:30',
      startTime: '05:30',
      title: 'Pray Fajr',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
    }),
    scheduledTask({
      id: 'new-dhuhr',
      time: '13:10',
      startTime: '13:10',
      title: 'Pray Dhuhr',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
    }),
  ],
  mode: 'from-now',
});
assert.deepEqual(prayerReplan.map((task) => task.id), ['pending-past-fajr', 'missed-dhuhr']);
console.log('PASS from-now keeps pending prayers and suppresses regenerated completed or missed prayers');

const regeneratedCommitment = mergePlannerScheduleTasks({
  existing: [scheduledTask({
    id: 'one-commitment',
    time: '11:00',
    startTime: '11:00',
    title: 'Old commitment',
    source: 'planner',
    kind: 'commitment',
    locked: true,
    status: 'skipped',
  })],
  planned: [
    scheduledTask({
      id: 'one-commitment',
      time: '12:00',
      startTime: '12:00',
      title: 'New commitment',
      source: 'planner',
      kind: 'commitment',
      locked: true,
    }),
    scheduledTask({
      id: 'one-commitment',
      time: '12:00',
      startTime: '12:00',
      title: 'Duplicate commitment',
      source: 'planner',
      kind: 'commitment',
      locked: true,
    }),
  ],
  mode: 'from-now',
});
assert.equal(regeneratedCommitment.length, 1);
assert.equal(regeneratedCommitment[0].title, 'New commitment');
console.log('PASS commitments are regenerated once and duplicate ids never survive merge');

const statusMerge = mergePlannerScheduleTasks({
  existing: [
    scheduledTask({
      id: 'skipped-session',
      time: '09:00',
      title: 'Skipped session',
      startTime: '09:00',
      source: 'planner',
      kind: 'track',
      status: 'skipped',
    }),
    scheduledTask({
      id: 'missed-fajr',
      time: '05:20',
      title: 'Pray Fajr',
      startTime: '05:20',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
      status: 'missed',
    }),
    scheduledTask({
      id: 'done-session',
      time: '09:15',
      title: 'Done session',
      startTime: '09:15',
      source: 'planner',
      kind: 'track',
      status: 'done',
    }),
    scheduledTask({
      id: 'pending-session',
      time: '10:00',
      title: 'Old pending session',
      startTime: '10:00',
      source: 'planner',
      kind: 'track',
    }),
    scheduledTask({
      id: 'commitment-refresh',
      time: '11:00',
      title: 'Old commitment',
      startTime: '11:00',
      source: 'planner',
      kind: 'commitment',
      locked: true,
      status: 'skipped',
    }),
  ],
  planned: [
    scheduledTask({
      id: 'skipped-session',
      time: '09:30',
      title: 'Replanned skipped session',
      startTime: '09:30',
      source: 'planner',
      kind: 'track',
    }),
    scheduledTask({
      id: `planner-${date}-prayer-fajr`,
      time: '05:45',
      title: 'Pray Fajr',
      startTime: '05:45',
      source: 'planner',
      kind: 'prayer',
      type: 'prayer',
    }),
    scheduledTask({
      id: 'done-session',
      time: '09:45',
      title: 'Replanned done session',
      startTime: '09:45',
      source: 'planner',
      kind: 'track',
    }),
    scheduledTask({
      id: 'new-session',
      time: '10:15',
      title: 'New pending session',
      startTime: '10:15',
      source: 'planner',
      kind: 'track',
    }),
    scheduledTask({
      id: 'commitment-refresh',
      time: '12:00',
      title: 'Fresh commitment',
      startTime: '12:00',
      source: 'planner',
      kind: 'commitment',
      locked: true,
    }),
  ],
  mode: 'full',
});
assert.equal(statusMerge.find((task) => task.id === 'skipped-session')?.status, 'skipped');
assert.equal(statusMerge.find((task) => task.id === 'done-session')?.status, 'done');
assert.ok(!statusMerge.some((task) => task.id === 'pending-session'));
assert.ok(statusMerge.some((task) => task.id === 'new-session'));
assert.equal(statusMerge.filter((task) => task.kind === 'prayer' && task.title === 'Pray Fajr').length, 1);
assert.equal(statusMerge.find((task) => task.id === 'missed-fajr')?.status, 'missed');
assert.equal(statusMerge.find((task) => task.id === 'commitment-refresh')?.title, 'Fresh commitment');
assert.equal(statusMerge.find((task) => task.id === 'commitment-refresh')?.status, 'pending');
console.log('PASS full replan preserves skipped, missed, and done items, replaces pending items, and refreshes commitments');

const faithProvince: Province = {
  id: 'faith-province',
  userId: 'fixture-user',
  name: 'Faith',
  slug: 'faith',
  url: '',
  apiKeyHash: '',
  pullSecret: '',
  weight: 1,
  active: true,
  cachedScore: 0,
  cachedDetails: {
    tafseerDone: true,
    verseDone: true,
    mulkDone: true,
    dhikrDone: true,
    islamicStudyMinutes: 0,
  },
  cachedAt: new Date(),
  lastPushedAt: null,
  lastPulledAt: null,
  createdAt: new Date(),
};
const blockedHintPlan = await preparePlannerSchedule(
  {
    userId: 'fixture-user',
    date,
    mode: 'from-now',
    now: '22:50',
    settings,
  },
  dependencies([
    scheduledTask({
      id: 'removed-islamic-study',
      time: '15:11',
      startTime: '15:11',
      title: 'Islamic study',
      source: 'planner',
      kind: 'flexible',
    }),
  ], {
    async listProvinceRows() { return [faithProvince]; },
    async getFaithAdhkarFlags() {
      return { morningAdhkar: true, eveningAdhkar: true, beforeSleepAdhkar: true };
    },
  })
);
assert.ok(!('error' in blockedHintPlan));
assert.ok(blockedHintPlan.dropped.some((item) => item.title === 'Islamic study'));
assert.ok(!blockedHintPlan.tasks?.some((task) => task.title === 'Islamic study'));
console.log('PASS removed but unplaceable pending hints are returned in the dropped list');

const shortFlexiblePlan = buildPlannerPlan({
  date,
  nowMinute: 600,
  settings: {
    wakeTime: settings.wakeTime,
    sleepTime: settings.sleepTime,
    breakMinutes: settings.breakMinutes,
    minSessionMinutes: settings.minSessionMinutes,
    slackPercent: settings.slackPercent,
    defaultTaskMinutes: settings.defaultTaskMinutes,
    preferredSessionMinutes: settings.preferredSessionMinutes,
    weekStart: settings.weekStart,
    stretchEnabled: false,
    stretchCapPercent: settings.stretchCapPercent,
    maxDailyFocusMinutes: settings.maxDailyFocusMinutes,
  },
  fixedBlocks: [],
  roadmapTasks: [],
  tracks: [],
  trackMinutesDone: {},
  flexibleItems: [{
    id: 'short',
    title: 'Short reflection',
    description: 'fixture',
    minutes: 10,
    minSessionMinutes: 10,
  }],
} satisfies PlannerEngineInput);
assert.equal(shortFlexiblePlan.sessions[0]?.plannedMinutes, 10);
console.log('PASS flexible hints can use a per-item minimum below the global session minimum');

let disabledReads = 0;
const disabledDependencies = dependencies([], {
  async getExistingTasks() { disabledReads += 1; return []; },
  async getPrayerTimes() { disabledReads += 1; return prayers; },
});
await assert.rejects(
  preparePlannerSchedule({
    userId: 'fixture-user',
    date,
    mode: 'full',
    now,
    settings: { ...settings, engineEnabled: false },
  }, disabledDependencies),
  /Planner engine is disabled/
);
assert.equal(disabledReads, 0);
console.log('PASS disabled adapter check performs no planner data reads');

console.log('All planner adapter verification checks passed.');
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
