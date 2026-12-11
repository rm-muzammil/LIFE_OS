import assert from 'node:assert/strict';
import {
  buildFixedBlocks,
  computeFreeGaps,
  findOverlaps,
} from '@/lib/planner/blocks';
import {
  applyPrayerOffsets,
  getPrayerTimesWithSource,
  resolvePrayerTimes,
  type PrayerTimesDependencies,
} from '@/lib/planner/prayer';
import {
  commitmentBufferWarning,
  parseCommitmentInput,
  parseSettingsInput,
  validateCommitment,
} from '@/lib/planner/validation';
import { formatMinutesAsTime } from '@/lib/planner/time';
import {
  DEFAULT_PLANNER_SETTINGS,
  type PlannerCommitmentRow,
  type PlannerSettings,
  type PrayerTimes,
} from '@/lib/planner/types';

async function main() {
const date = '2026-11-06';
const settings: PlannerSettings = {
  ...DEFAULT_PLANNER_SETTINGS,
  userId: '',
  wakeTime: '05:00',
  sleepTime: '23:00',
};
const prayerTimes: PrayerTimes = {
  fajr: '05:20',
  dhuhr: '12:00',
  asr: '15:30',
  maghrib: '18:00',
  isha: '19:30',
};

function commitment(
  id: string,
  values: Partial<PlannerCommitmentRow> = {}
): PlannerCommitmentRow {
  return {
    id,
    userId: '',
    importBatchId: null,
    title: id,
    kind: 'lecture',
    weekday: 5,
    date: null,
    startTime: '11:40',
    endTime: '12:10',
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    validFrom: null,
    validTo: null,
    location: null,
    notes: null,
    active: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...values,
  };
}

const blocks = buildFixedBlocks({
  date,
  settings,
  prayers: prayerTimes,
  commitments: [
    commitment('lecture-a', {
      title: 'Lecture A',
      startTime: '10:00',
      endTime: '11:45',
      validFrom: '2026-11-01',
      validTo: '2026-11-30',
    }),
    commitment('work-overlap', {
      kind: 'work',
      title: 'Work overlap',
      startTime: '11:30',
      endTime: '12:20',
    }),
    commitment('cancelled-lecture', { title: 'Cancelled lecture' }),
    commitment('not-started', { validFrom: '2026-11-07' }),
    commitment('expired', { validTo: '2026-11-05' }),
    commitment('early-buffer', {
      title: 'Early commitment',
      startTime: '00:15',
      endTime: '01:00',
      bufferBeforeMinutes: 30,
    }),
    commitment('late-buffer', {
      title: 'Late commitment',
      startTime: '23:15',
      endTime: '23:50',
      bufferAfterMinutes: 30,
    }),
  ],
  cancelledCommitmentIds: new Set(['cancelled-lecture']),
});

assert(blocks.some((block) => block.commitmentId === 'lecture-a'), 'valid range includes occurrence');
assert(!blocks.some((block) => block.commitmentId === 'not-started'), 'valid_from excludes early occurrence');
assert(!blocks.some((block) => block.commitmentId === 'expired'), 'valid_to excludes late occurrence');
assert(!blocks.some((block) => block.commitmentId === 'cancelled-lecture'), 'cancelled occurrence is omitted');
const earlyBuffered = blocks.find((block) => block.commitmentId === 'early-buffer');
assert.equal(earlyBuffered?.startMinute, 0, 'early buffer is clamped to midnight');
assert.equal(earlyBuffered?.endMinute, 60);
assert.equal(formatMinutesAsTime(earlyBuffered!.startMinute), '00:00');
const lateBuffered = blocks.find((block) => block.commitmentId === 'late-buffer');
assert.equal(lateBuffered?.startMinute, 1395);
assert.equal(lateBuffered?.endMinute, 1440, 'late buffer uses midnight as its exclusive end boundary');
assert.equal(formatMinutesAsTime(lateBuffered!.endMinute), '00:00', 'midnight boundary displays as 00:00');
assert.deepEqual(
  computeFreeGaps([lateBuffered!], 1439, 1440),
  [],
  'late buffered commitment occupies the final minute before midnight'
);
assert(findOverlaps(blocks).some((warning) => warning.firstBlockId.includes('lecture-a') ||
  warning.secondBlockId.includes('lecture-a')), 'overlapping commitments produce warnings');
assert(findOverlaps(blocks).some((warning) =>
  warning.firstBlockId === 'prayer-dhuhr' || warning.secondBlockId === 'prayer-dhuhr'
), 'commitment/prayer overlap produces a warning');

const dhuhr = blocks.find((block) => block.id === 'prayer-dhuhr');
assert(dhuhr);
assert.equal(dhuhr.endMinute - 12 * 60, settings.jumuahBlockMinutes, 'Friday Dhuhr uses Jumuah duration');

const sleep = blocks.filter((block) => block.kind === 'sleep');
assert.deepEqual(
  sleep.map(({ startMinute, endMinute }) => [startMinute, endMinute]),
  [[0, 300], [1380, 1440]],
  'overnight sleep is clipped into today at midnight'
);

assert.deepEqual(
  computeFreeGaps([
    { id: 'early', title: 'Early', kind: 'commitment', startMinute: 60, endMinute: 120 },
    { id: 'late', title: 'Late', kind: 'commitment', startMinute: 1380, endMinute: 1500 },
  ]),
  [
    { startMinute: 0, endMinute: 60, minutes: 60 },
    { startMinute: 120, endMinute: 1380, minutes: 1260 },
  ],
  'gap computation clips blocks across the day boundary'
);

const manualPrayerTimes: PrayerTimes = {
  fajr: '05:10',
  dhuhr: '12:10',
  asr: '15:40',
  maghrib: '18:10',
  isha: '19:40',
};
const autoSettings: PlannerSettings = {
  ...settings,
  prayerAuto: true,
  prayerCity: 'Test City',
  prayerCountry: 'Test Country',
};
const mockedNetworkCalls: string[] = [];
const manualFallback = await resolvePrayerTimes({
  settings: autoSettings,
  cached: null,
  manual: manualPrayerTimes,
}, async () => {
  mockedNetworkCalls.push('aladhan');
  throw new Error('mocked network failure');
});
assert.equal(manualFallback.source, 'manual', 'network failure falls back to manual times');
assert.equal(manualFallback.degraded, true, 'network fallback is marked degraded');
assert.deepEqual(mockedNetworkCalls, ['aladhan'], 'automatic source is attempted before fallback');

const defaultFallback = await resolvePrayerTimes({
  settings: autoSettings,
  cached: null,
  manual: null,
}, async () => {
  mockedNetworkCalls.push('aladhan');
  throw new Error('mocked network failure');
});
assert.equal(defaultFallback.source, 'default', 'missing manual times fall back to defaults');
assert.equal(defaultFallback.degraded, true);
assert.deepEqual(mockedNetworkCalls, ['aladhan', 'aladhan']);

const staleManualCache = await resolvePrayerTimes({
  settings: autoSettings,
  cached: { times: manualPrayerTimes, source: 'manual' },
  manual: null,
}, async () => {
  mockedNetworkCalls.push('aladhan');
  return null;
});
assert.equal(staleManualCache.source, 'default', 'non-auto cached fallback is not reused');
assert.deepEqual(mockedNetworkCalls, ['aladhan', 'aladhan', 'aladhan']);

function prayerDependencies(
  overrides: Partial<PrayerTimesDependencies> = {}
): PrayerTimesDependencies {
  return {
    async getSettings(userId) { return { ...settings, userId }; },
    async getCached() { return null; },
    async getManual() { return null; },
    async cacheTimes() {},
    async fetchAuto() { return null; },
    ...overrides,
  };
}

let settingsReads = 0;
const manualAfterSettingsFailure = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getSettings() {
    settingsReads += 1;
    throw new Error('settings read unavailable');
  },
  async getManual() { return manualPrayerTimes; },
}));
assert.equal(settingsReads, 2, 'settings read retries once');
assert.equal(manualAfterSettingsFailure.lookupSource, 'manual');
assert.equal(manualAfterSettingsFailure.degraded, true);

let manualRetryReads = 0;
const manualAfterRetrySuccess = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getManual() {
    manualRetryReads += 1;
    if (manualRetryReads === 1) throw new Error('first manual read unavailable');
    return manualPrayerTimes;
  },
}));
assert.equal(manualRetryReads, 2, 'manual read retries once');
assert.equal(manualAfterRetrySuccess.lookupSource, 'manual');
assert.equal(manualAfterRetrySuccess.degraded, false);
assert.deepEqual(
  manualAfterRetrySuccess,
  {
    ...manualPrayerTimes,
    calculatedTimes: manualPrayerTimes,
    source: 'manual',
    lookupSource: 'manual',
    adjusted: false,
    isFriday: true,
    degraded: false,
  },
  'retry success uses the real manual value without degradation'
);

const offsetSettings: PlannerSettings = {
  ...autoSettings,
  fajrOffsetMinutes: -60,
  dhuhrOffsetMinutes: 60,
  asrOffsetMinutes: 15,
  maghribOffsetMinutes: 0,
  ishaOffsetMinutes: -10,
};
const offsetResult = applyPrayerOffsets({
  fajr: '00:20',
  dhuhr: '23:50',
  asr: '15:30',
  maghrib: '18:00',
  isha: '19:30',
}, offsetSettings);
assert.deepEqual(offsetResult, {
  times: {
    fajr: '00:00',
    dhuhr: '23:59',
    asr: '15:45',
    maghrib: '18:00',
    isha: '19:20',
  },
  adjusted: true,
}, 'offsets are clamped to the same day');

let cachedRawTimes: PrayerTimes | null = null;
const adjustedAutomaticTimes = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getSettings(userId) { return { ...offsetSettings, userId }; },
  async fetchAuto() { return prayerTimes; },
  async cacheTimes(_userId, _date, times) { cachedRawTimes = times; },
}));
assert.deepEqual(cachedRawTimes, prayerTimes, 'the prayer cache stores unadjusted calculated times');
assert.equal(adjustedAutomaticTimes.fajr, '04:20');
assert.equal(adjustedAutomaticTimes.dhuhr, '13:00');
assert.deepEqual(adjustedAutomaticTimes.calculatedTimes, prayerTimes);
assert.equal(adjustedAutomaticTimes.adjusted, true);

const unadjustedManualTimes = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getSettings(userId) { return { ...offsetSettings, userId, prayerAuto: false }; },
  async getManual() { return prayerTimes; },
}));
assert.equal(unadjustedManualTimes.fajr, prayerTimes.fajr, 'manual prayer times ignore offsets');
assert.equal(unadjustedManualTimes.adjusted, false);

let failedSettingsReads = 0;
let failedCacheReads = 0;
let failedManualReads = 0;
let cacheWrites = 0;
const unavailablePrayerTimes = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getSettings() {
    failedSettingsReads += 1;
    throw new Error('settings read unavailable');
  },
  async getCached() {
    failedCacheReads += 1;
    throw new Error('cache read unavailable');
  },
  async getManual() {
    failedManualReads += 1;
    throw new Error('manual read unavailable');
  },
  async cacheTimes() { cacheWrites += 1; },
}));
assert.equal(failedSettingsReads, 2);
assert.equal(failedCacheReads, 2);
assert.equal(failedManualReads, 2);
assert.equal(unavailablePrayerTimes.lookupSource, 'default');
assert.equal(unavailablePrayerTimes.degraded, true);
assert.equal(cacheWrites, 0);

const unconfiguredPrayerTimes = await getPrayerTimesWithSource(
  'fixture-user',
  date,
  prayerDependencies()
);
assert.equal(unconfiguredPrayerTimes.lookupSource, 'default');
assert.equal(unconfiguredPrayerTimes.degraded, false);

let automaticLookups = 0;
const cachedPrayerTimes = await getPrayerTimesWithSource('fixture-user', date, prayerDependencies({
  async getSettings(userId) {
    return { ...autoSettings, userId };
  },
  async getCached() {
    return { times: prayerTimes, source: 'auto' };
  },
  async fetchAuto() {
    automaticLookups += 1;
    throw new Error('Aladhan unavailable');
  },
}));
assert.equal(cachedPrayerTimes.lookupSource, 'cache');
assert.equal(cachedPrayerTimes.degraded, false);
assert.equal(automaticLookups, 0, 'a valid automatic cache avoids a network lookup');

const cityWithWhitespace = parseSettingsInput({ prayerCity: '  Lahore  ' });
assert.deepEqual(cityWithWhitespace, { ok: true, value: { prayerCity: 'Lahore' } });
assert.equal(parseSettingsInput({ prayerCountry: '  ' }).ok, false, 'blank location is rejected');
assert.equal(parseSettingsInput({ prayerCity: 'La\nhore' }).ok, false, 'control characters are rejected');
assert.equal(parseSettingsInput({ prayerCity: `x${'a'.repeat(100)}` }).ok, false, 'overlong location is rejected');

const crossingMidnight = parseCommitmentInput({
  title: 'Night shift',
  kind: 'work',
  weekday: 1,
  date: null,
  startTime: '23:30',
  endTime: '00:30',
  validFrom: null,
  validTo: null,
  location: null,
  notes: null,
  active: true,
});
assert(crossingMidnight.ok);
assert.match(validateCommitment(crossingMidnight.value as Parameters<typeof validateCommitment>[0]) ?? '', /split this into two entries at midnight/);
assert.equal(commitmentBufferWarning({
  startTime: '00:15',
  endTime: '01:00',
  bufferBeforeMinutes: 30,
  bufferAfterMinutes: 0,
}), 'travel buffer extends past midnight; blocked time will be clamped to the day boundary');
assert.equal(commitmentBufferWarning({
  startTime: '23:15',
  endTime: '23:50',
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 30,
}), 'travel buffer extends past midnight; blocked time will be clamped to the day boundary');
assert.equal(commitmentBufferWarning({
  startTime: '23:00',
  endTime: '23:30',
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 30,
}), 'travel buffer extends past midnight; blocked time will be clamped to the day boundary');

console.log('Planner foundation verification passed: overlaps, cancellation, validity, Friday Dhuhr, gaps, sleep, and prayer fallback.');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
