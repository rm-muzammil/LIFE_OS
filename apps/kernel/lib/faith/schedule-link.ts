import type { FaithDailyLogInput } from '@/lib/faith/daily-log';
import type { FaithScheduleSnapshot, PrayerTimesConfig, ScheduledTask, TaskStatus } from '@/lib/types';

export type FaithScheduleChanges = Partial<Pick<
  FaithDailyLogInput,
  | 'fajr'
  | 'dhuhr'
  | 'asr'
  | 'maghrib'
  | 'isha'
  | 'morningAdhkar'
  | 'eveningAdhkar'
  | 'beforeSleepAdhkar'
  | 'laIlaha'
  | 'subhanallahi'
  | 'tafseerDone'
  | 'verseDone'
  | 'islamicStudyMinutes'
  | 'surahMulk'
  | 'surahKahf'
>>;

export function isPrayerScheduleTask(task: ScheduledTask): boolean {
  return task.type === 'prayer' || task.kind === 'prayer';
}

export function isPrayerWindowOpen(
  task: ScheduledTask,
  now: Date,
  calculatedPrayerTimes: PrayerTimesConfig
): boolean {
  if (!isPrayerScheduleTask(task)) return false;
  const prayer = prayerNameForTask(task);
  if (!prayer) return false;
  const [startHour, startMinute] = calculatedPrayerTimes[prayer].split(':').map(Number);
  const start = startHour * 60 + startMinute;
  const threshold = resolvePrayerOnTimeUntil(prayer, calculatedPrayerTimes);
  if (!threshold) return false;
  const [endHour, endMinute] = threshold.split(':').map(Number);
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  return nowMinute >= start && nowMinute < endHour * 60 + endMinute;
}

export function prayerNameForTask(
  task: ScheduledTask
): keyof PrayerTimesConfig | null {
  if (!isPrayerScheduleTask(task)) return null;
  const title = /^pray (fajr|dhuhr|asr|maghrib|isha)$/i.exec(task.title.trim());
  const value = (title?.[1] ?? task.timeLabel).toLowerCase();
  return value === 'fajr' || value === 'dhuhr' || value === 'asr' ||
    value === 'maghrib' || value === 'isha'
    ? value
    : null;
}

export function resolvePrayerOnTimeUntil(
  prayerName: string,
  prayerTimes: PrayerTimesConfig
): string | null {
  const prayer = prayerName.toLowerCase();
  if (prayer === 'fajr') {
    const [hour, minute] = prayerTimes.fajr.split(':').map(Number);
    const total = Math.min(1439, hour * 60 + minute + 80);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  if (prayer === 'dhuhr') return prayerTimes.asr;
  if (prayer === 'asr') return prayerTimes.maghrib;
  if (prayer === 'maghrib') return prayerTimes.isha;
  if (prayer === 'isha') return '23:59';
  return null;
}

function snapshotFaithChanges(
  input: FaithDailyLogInput,
  changes: FaithScheduleChanges
): FaithScheduleSnapshot {
  return {
    ...(changes.fajr !== undefined && { fajr: input.fajr }),
    ...(changes.dhuhr !== undefined && { dhuhr: input.dhuhr }),
    ...(changes.asr !== undefined && { asr: input.asr }),
    ...(changes.maghrib !== undefined && { maghrib: input.maghrib }),
    ...(changes.isha !== undefined && { isha: input.isha }),
    ...(changes.morningAdhkar !== undefined && { morningAdhkar: input.morningAdhkar }),
    ...(changes.eveningAdhkar !== undefined && { eveningAdhkar: input.eveningAdhkar }),
    ...(changes.beforeSleepAdhkar !== undefined && { beforeSleepAdhkar: input.beforeSleepAdhkar }),
    ...(changes.laIlaha !== undefined && { laIlaha: input.laIlaha }),
    ...(changes.subhanallahi !== undefined && { subhanallahi: input.subhanallahi }),
    ...(changes.tafseerDone !== undefined && { tafseerDone: input.tafseerDone }),
    ...(changes.verseDone !== undefined && { verseDone: input.verseDone }),
    ...(changes.islamicStudyMinutes !== undefined && {
      islamicStudyMinutes: input.islamicStudyMinutes,
    }),
    ...(changes.surahMulk !== undefined && { surahMulk: input.surahMulk }),
    ...(changes.surahKahf !== undefined && { surahKahf: input.surahKahf }),
  };
}

function applyChanges(input: FaithDailyLogInput, changes: FaithScheduleChanges): void {
  if (changes.fajr !== undefined) input.fajr = changes.fajr;
  if (changes.dhuhr !== undefined) input.dhuhr = changes.dhuhr;
  if (changes.asr !== undefined) input.asr = changes.asr;
  if (changes.maghrib !== undefined) input.maghrib = changes.maghrib;
  if (changes.isha !== undefined) input.isha = changes.isha;
  if (changes.morningAdhkar !== undefined) input.morningAdhkar = changes.morningAdhkar;
  if (changes.eveningAdhkar !== undefined) input.eveningAdhkar = changes.eveningAdhkar;
  if (changes.beforeSleepAdhkar !== undefined) input.beforeSleepAdhkar = changes.beforeSleepAdhkar;
  if (changes.laIlaha !== undefined) input.laIlaha = changes.laIlaha;
  if (changes.subhanallahi !== undefined) input.subhanallahi = changes.subhanallahi;
  if (changes.tafseerDone !== undefined) input.tafseerDone = changes.tafseerDone;
  if (changes.verseDone !== undefined) input.verseDone = changes.verseDone;
  if (changes.islamicStudyMinutes !== undefined) {
    input.islamicStudyMinutes = Math.max(input.islamicStudyMinutes ?? 0, changes.islamicStudyMinutes);
  }
  if (changes.surahMulk !== undefined) input.surahMulk = changes.surahMulk;
  if (changes.surahKahf !== undefined) input.surahKahf = changes.surahKahf;
}

function restoreChanges(
  input: FaithDailyLogInput,
  changes: FaithScheduleChanges,
  snapshot?: FaithScheduleSnapshot
): void {
  if (changes.fajr !== undefined) input.fajr = snapshot?.fajr ?? false;
  if (changes.dhuhr !== undefined) input.dhuhr = snapshot?.dhuhr ?? false;
  if (changes.asr !== undefined) input.asr = snapshot?.asr ?? false;
  if (changes.maghrib !== undefined) input.maghrib = snapshot?.maghrib ?? false;
  if (changes.isha !== undefined) input.isha = snapshot?.isha ?? false;
  if (changes.morningAdhkar !== undefined) input.morningAdhkar = snapshot?.morningAdhkar ?? false;
  if (changes.eveningAdhkar !== undefined) input.eveningAdhkar = snapshot?.eveningAdhkar ?? false;
  if (changes.beforeSleepAdhkar !== undefined) {
    input.beforeSleepAdhkar = snapshot?.beforeSleepAdhkar ?? false;
  }
  if (changes.laIlaha !== undefined) input.laIlaha = snapshot?.laIlaha ?? false;
  if (changes.subhanallahi !== undefined) input.subhanallahi = snapshot?.subhanallahi ?? false;
  if (changes.tafseerDone !== undefined) input.tafseerDone = snapshot?.tafseerDone ?? false;
  if (changes.verseDone !== undefined) input.verseDone = snapshot?.verseDone ?? false;
  if (changes.islamicStudyMinutes !== undefined && snapshot?.islamicStudyMinutes !== undefined) {
    input.islamicStudyMinutes = snapshot.islamicStudyMinutes;
  }
  if (changes.surahMulk !== undefined) input.surahMulk = snapshot?.surahMulk ?? false;
  if (changes.surahKahf !== undefined) input.surahKahf = snapshot?.surahKahf ?? false;
}

export function prepareScheduledTaskStatus(
  task: ScheduledTask,
  status: TaskStatus,
  now: Date,
  currentlyDone = task.status === 'done',
  calculatedPrayerTimes?: PrayerTimesConfig
): ScheduledTask {
  const updated = { ...task, status };
  const changes = mapScheduledTaskToFaithChanges(task);
  if (isPrayerScheduleTask(task) && status === 'done') {
    const prayerName = prayerNameForTask(task);
    updated.onTimeUntil = prayerName && calculatedPrayerTimes
      ? resolvePrayerOnTimeUntil(prayerName, calculatedPrayerTimes) ?? undefined
      : undefined;
  }
  if (
    status === 'done' &&
    !currentlyDone &&
    !task.onTimeCounted &&
    changes &&
    calculatedPrayerTimes &&
    isPrayerWindowOpen(updated, now, calculatedPrayerTimes)
  ) {
    updated.onTimeCounted = true;
  }
  if (
    currentlyDone &&
    (status === 'pending' || status === 'skipped' || status === 'missed')
  ) {
    delete updated.onTimeCounted;
    delete updated.faithSyncPrevious;
  }
  return updated;
}

export function prepareFaithDailyLogUpdate(
  task: ScheduledTask,
  updatedTask: ScheduledTask,
  input: FaithDailyLogInput,
  status: TaskStatus,
  currentlyDone = task.status === 'done'
): { task: ScheduledTask; input: FaithDailyLogInput; shouldSync: boolean } {
  const changes = mapScheduledTaskToFaithChanges(task);
  if (!changes) return { task: updatedTask, input, shouldSync: false };

  if (status === 'done') {
    const updated = { ...updatedTask };
    if (task.status !== 'done' && !currentlyDone) {
      updated.faithSyncPrevious = snapshotFaithChanges(input, changes);
    }
    if (updated.onTimeCounted && !task.onTimeCounted) {
      input.onTime = (input.onTime ?? 0) + 1;
    }
    applyChanges(input, changes);
    return { task: updated, input, shouldSync: true };
  }

  if (
    currentlyDone &&
    (status === 'pending' || status === 'skipped' || status === 'missed')
  ) {
    restoreChanges(input, changes, task.faithSyncPrevious);
    if (changes.islamicStudyMinutes !== undefined && task.faithSyncPrevious?.islamicStudyMinutes === undefined) {
      input.islamicStudyMinutes = Math.max(
        0,
        (input.islamicStudyMinutes ?? 0) - changes.islamicStudyMinutes
      );
    }
    if (task.onTimeCounted) input.onTime = Math.max(0, (input.onTime ?? 0) - 1);
    return { task: updatedTask, input, shouldSync: true };
  }

  return { task: updatedTask, input, shouldSync: false };
}

export function mapScheduledTaskToFaithChanges(
  task: ScheduledTask
): FaithScheduleChanges | null {
  const title = task.title.trim().toLowerCase().replace(/[-\s]+/g, ' ');

  if (isPrayerScheduleTask(task)) {
    const prayer = /^pray (fajr|dhuhr|asr|maghrib|isha)$/.exec(title)?.[1];
    switch (prayer) {
      case 'fajr': return { fajr: true };
      case 'dhuhr': return { dhuhr: true };
      case 'asr': return { asr: true };
      case 'maghrib': return { maghrib: true };
      case 'isha': return { isha: true };
      default: return null;
    }
  }

  if (title.includes('la ilaha illallah') && title.includes('subhanallahi')) {
    return { laIlaha: true, subhanallahi: true };
  }
  if (title.includes('surah al mulk')) return { surahMulk: true };
  if (title.includes('surah al kahf')) return { surahKahf: true };
  if (title.includes('daily verse memorization')) return { verseDone: true };
  if (title.includes('raku session') && title.includes('tafseer')) {
    return { tafseerDone: true };
  }
  if (title.includes('islamic study')) {
    return { islamicStudyMinutes: task.plannedMinutes || 15 };
  }
  if (title.includes('morning') && title.includes('adhkar')) {
    return { morningAdhkar: true };
  }
  if (title.includes('evening') && title.includes('adhkar')) {
    return { eveningAdhkar: true };
  }
  if (title.includes('before sleep') && title.includes('adhkar')) {
    return { beforeSleepAdhkar: true };
  }
  return null;
}

export function isFaithScheduleTaskDone(
  task: ScheduledTask,
  log: FaithDailyLogInput | null
): boolean {
  const changes = mapScheduledTaskToFaithChanges(task);
  if (!changes || !log) return false;

  for (const field of Object.keys(changes) as Array<keyof FaithScheduleChanges>) {
    const expected = changes[field];
    if (expected === undefined) continue;
    const actual = log[field];
    if (typeof expected === 'number' ? typeof actual !== 'number' || actual < expected : actual !== true) {
      return false;
    }
  }
  return true;
}
