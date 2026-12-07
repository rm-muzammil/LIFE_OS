import { and, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { db } from '@/db';
import {
  dailySchedule,
  provinces,
  roadmapTasks,
  type DailySchedule,
  type PlannerCommitment,
  type PlannerTrack,
  type Province,
  type RoadmapTask,
  type FaithDailyLog,
} from '@/db/schema';
import {
  buildPlannerPlan,
  type FlexibleCandidate,
  getReplaceablePlannerEntryIds,
  type PlannerEngineSettings,
  type DroppedPlanItem,
  type RoadmapTaskCandidate,
  type TrackCandidate,
} from '@/lib/planner/engine';
import { buildFixedBlocks, commitmentsForDate } from '@/lib/planner/blocks';
import { addCalendarDays, formatMinutesAsTime, parseTimeToMinutes, weekdayForDate } from '@/lib/planner/time';
import {
  type PlannerCommitmentRow,
  type PlannerSettings,
  type PrayerTimes,
  type PreferredWindow,
} from '@/lib/planner/types';
import { getPlannerSettings, listCommitmentExceptions, listCommitments, listTracks } from '@/lib/planner/repo';
import {
  getPrayerTimesWithSource,
  type PrayerTimesLookupSource,
} from '@/lib/planner/prayer';
import { resolvePrayerOnTimeUntil } from '@/lib/faith/schedule-link';
import { getDailyLog } from '@/lib/faith/daily-log';
import {
  buildProvinceContext,
  extractPendingTaskHints,
  resolvePrayerHideAfter,
  type TaskHint,
} from '@/lib/scheduler';
import { getTask, updateTask } from '@/lib/roadmap/repo';
import { refreshRoadmapProvinceScore } from '@/lib/roadmap/api';
import { todayPKT } from '@/lib/time';
import type { ScheduledTask, TaskProvince } from '@/lib/types';

const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const;
type PrayerName = (typeof PRAYER_NAMES)[number];

const HINT_ESTIMATES: Readonly<Record<string, number>> = {
  'Raku session (tafseer + tajweed + vocab)': 30,
  'Daily verse memorization': 15,
  'Surah Al-Mulk': 10,
  'Surah Al-Kahf': 20,
  'La ilaha illallah x100 + Subhanallahi x100': 10,
  'Islamic study': 15,
  'Workout session': 45,
  'Log calories / protein target': 10,
  'Log income/expense transactions': 10,
  'Check goal progress': 10,
  'Call parents': 15,
  'Deep work block': 60,
  'Complete work tasks': 30,
  'Professional development': 30,
  'Weekly review': 20,
  'Character ratings': 10,
  'Hadith reflection': 15,
  'Morning adhkar': 10,
  'Evening adhkar': 10,
  'Before-sleep adhkar': 5,
};

const HINT_WINDOWS: Readonly<Record<string, PreferredWindow>> = {
  'Surah Al-Mulk': 'night',
  'Log calories / protein target': 'night',
  'Character ratings': 'night',
  'Raku session (tafseer + tajweed + vocab)': 'morning',
  'Daily verse memorization': 'morning',
  'Islamic study': 'morning',
  'Deep work block': 'morning',
  'Complete work tasks': 'morning',
  'Professional development': 'afternoon',
  'Workout session': 'afternoon',
  'Hadith reflection': 'evening',
  'Weekly review': 'evening',
  'Log income/expense transactions': 'evening',
  'Check goal progress': 'evening',
  'Call parents': 'evening',
  'La ilaha illallah x100 + Subhanallahi x100': 'any',
  'Surah Al-Kahf': 'any',
  'Morning adhkar': 'morning',
  'Evening adhkar': 'afternoon',
  'Before-sleep adhkar': 'night',
};

export type PlannerFaithAdhkarFlags = Pick<
  FaithDailyLog,
  'morningAdhkar' | 'eveningAdhkar' | 'beforeSleepAdhkar'
>;

export function adhkarHintsForFlags(flags: PlannerFaithAdhkarFlags | null): TaskHint[] {
  const items = [
    { key: 'morningAdhkar', label: 'Morning adhkar' },
    { key: 'eveningAdhkar', label: 'Evening adhkar' },
    { key: 'beforeSleepAdhkar', label: 'Before-sleep adhkar' },
  ] as const;
  return items
    .filter(({ key }) => !flags?.[key])
    .map(({ label }) => ({
      province: 'faith',
      label,
      reason: 'Count each part in Faith > Dhikr',
    }));
}

export function preferredWindowForHintLabel(label: string): PreferredWindow {
  if (Object.prototype.hasOwnProperty.call(HINT_WINDOWS, label)) {
    return HINT_WINDOWS[label];
  }
  console.warn('Planner encountered an unknown province hint; using any time window');
  return 'any';
}

type ScheduleHistoryRow = Pick<DailySchedule, 'date' | 'tasks'>;
type PlannerPrayerTimes = PrayerTimes & {
  calculatedTimes?: PrayerTimes;
  lookupSource?: PrayerTimesLookupSource;
  degraded?: boolean;
};

export interface PlannerAdapterDependencies {
  getExistingTasks(userId: string, date: string): Promise<ScheduledTask[]>;
  listCommitments(userId: string): Promise<PlannerCommitment[]>;
  listCommitmentExceptions(userId: string, date: string): Promise<Array<{ commitmentId: string }>>;
  listTracks(userId: string): Promise<PlannerTrack[]>;
  listDueRoadmapTasks(userId: string, date: string): Promise<RoadmapTask[]>;
  listProvinceRows(userId: string): Promise<Province[]>;
  getFaithAdhkarFlags(userId: string, date: string): Promise<PlannerFaithAdhkarFlags | null>;
  listScheduleHistory(userId: string, startDate: string, endDate: string): Promise<ScheduleHistoryRow[]>;
  getPrayerTimes(userId: string, date: string): Promise<PlannerPrayerTimes>;
}

const defaultDependencies: PlannerAdapterDependencies = {
  async getExistingTasks(userId, date) {
    const [row] = await db.select({ tasks: dailySchedule.tasks }).from(dailySchedule)
      .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)))
      .limit(1);
    if (!row) return [];
    if (!Array.isArray(row.tasks)) throw new Error('Stored schedule tasks must be an array');
    return row.tasks as ScheduledTask[];
  },
  listCommitments,
  listCommitmentExceptions,
  listTracks,
  async listDueRoadmapTasks(userId, date) {
    return db.select().from(roadmapTasks).where(and(
      eq(roadmapTasks.userId, userId),
      eq(roadmapTasks.status, 'todo'),
      isNotNull(roadmapTasks.dueDate),
      lte(roadmapTasks.dueDate, date)
    ));
  },
  async listProvinceRows(userId) {
    return db.select().from(provinces)
      .where(and(eq(provinces.userId, userId), eq(provinces.active, true)));
  },
  async getFaithAdhkarFlags(userId, date) {
    const row = await getDailyLog(userId, date);
    return row
      ? {
          morningAdhkar: row.morningAdhkar,
          eveningAdhkar: row.eveningAdhkar,
          beforeSleepAdhkar: row.beforeSleepAdhkar,
        }
      : null;
  },
  async listScheduleHistory(userId, startDate, endDate) {
    return db.select({ date: dailySchedule.date, tasks: dailySchedule.tasks }).from(dailySchedule)
      .where(and(
        eq(dailySchedule.userId, userId),
        gte(dailySchedule.date, startDate),
        lte(dailySchedule.date, endDate)
      ));
  },
  async getPrayerTimes(userId, date) {
    return getPrayerTimesWithSource(userId, date);
  },
};

export interface PreparePlannerScheduleParams {
  userId: string;
  date: string;
  mode: 'full' | 'from-now';
  now: string;
  settings: PlannerSettings;
  confirmedReplaceAi?: boolean;
}

export interface PreparedPlannerSchedule {
  tasks: ScheduledTask[] | null;
  confirmationRequired: boolean;
  taskCount?: number;
  prayerSource: PrayerTimesLookupSource;
  degraded: boolean;
  dropped: DroppedPlanItem[];
}

export interface PlannerSchedulePrayerTimesError {
  error: 'prayer-times-unavailable';
  tasks: null;
  confirmationRequired: false;
  prayerSource: 'default';
  degraded: true;
}

export type PreparePlannerScheduleResult =
  | PreparedPlannerSchedule
  | PlannerSchedulePrayerTimesError;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlannerTask(value: unknown): value is ScheduledTask {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.status === 'string' &&
    typeof value.source === 'string';
}

function normalizedPrayerName(title: string): PrayerName | null {
  const normalized = title.trim().toLowerCase().replace(/^pray\s+/, '');
  return PRAYER_NAMES.find((name) => name.toLowerCase() === normalized) ?? null;
}

export function hasLegacyAiPrayerDuplicate(
  tasks: ScheduledTask[],
  prayerTimes: PrayerTimes
): boolean {
  return tasks.some((task) => {
    if (
      task.status !== 'pending' ||
      task.type !== 'prayer' ||
      task.locked ||
      (task.source !== undefined && task.source !== 'ai')
    ) return false;
    const prayerName = normalizedPrayerName(task.title);
    const itemMinute = parseTimeToMinutes(task.time);
    const prayerMinute = prayerName
      ? parseTimeToMinutes(prayerTimes[prayerName.toLowerCase() as keyof PrayerTimes])
      : null;
    return itemMinute !== null && prayerMinute !== null && Math.abs(itemMinute - prayerMinute) <= 60;
  });
}

function isAiTask(task: ScheduledTask): boolean {
  return task.source === 'ai' || task.source === undefined;
}

function scheduleMinute(task: ScheduledTask): number | null {
  const time = task.startTime ?? task.time;
  return typeof time === 'string' ? parseTimeToMinutes(time) : null;
}

function stableSortTasks(tasks: ScheduledTask[]): ScheduledTask[] {
  return tasks
    .map((task, index) => ({ task, index, minute: scheduleMinute(task) }))
    .sort((first, second) => {
      if (first.minute === null && second.minute === null) return first.index - second.index;
      if (first.minute === null) return 1;
      if (second.minute === null) return -1;
      return first.minute - second.minute || first.index - second.index;
    })
    .map(({ task }) => task);
}

export function mergePlannerScheduleTasks(params: {
  existing: ScheduledTask[];
  planned: ScheduledTask[];
  mode: 'full' | 'from-now';
  replaceLegacyAi?: boolean;
}): ScheduledTask[] {
  const replaceableIds = new Set(getReplaceablePlannerEntryIds(
    params.existing.map((task) => ({
      id: task.id,
      status: task.status,
      source: task.source,
      locked: task.locked,
      kind: task.kind,
      type: task.type,
    })),
    params.mode
  ));
  const keptById = new Set<string>();
  const kept = params.existing.filter((task) => {
    if (params.replaceLegacyAi && task.status === 'pending' && isAiTask(task) && !task.locked) {
      return false;
    }
    if (replaceableIds.has(task.id) || keptById.has(task.id)) return false;
    keptById.add(task.id);
    return true;
  });

  const keptPrayerNames = new Set(
    kept
      .filter((task) => task.kind === 'prayer' || task.type === 'prayer')
      .map((task) => normalizedPrayerName(task.title))
      .filter((name): name is PrayerName => name !== null)
  );
  const keptIdentityKeys = new Set(
    kept.map(scheduleIdentityKey).filter((key): key is string => key !== null)
  );
  const resultIds = new Set(kept.map((task) => task.id));
  const resultIdentityKeys = new Set(keptIdentityKeys);
  const additions: ScheduledTask[] = [];
  for (const task of params.planned) {
    if (resultIds.has(task.id)) continue;
    if (task.kind === 'prayer') {
      const prayerName = normalizedPrayerName(task.title);
      if (prayerName && keptPrayerNames.has(prayerName)) continue;
    }
    const identityKey = scheduleIdentityKey(task);
    if (identityKey && resultIdentityKeys.has(identityKey)) continue;
    additions.push(task);
    resultIds.add(task.id);
    if (identityKey) resultIdentityKeys.add(identityKey);
  }
  return stableSortTasks([...kept, ...additions]);
}

function normalizedTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function scheduleIdentityKey(task: ScheduledTask): string | null {
  if (task.roadmapTaskId) return `roadmap:${task.roadmapTaskId}`;
  if (
    task.kind === 'track' ||
    task.trackId ||
    task.kind === 'prayer' ||
    task.type === 'prayer' ||
    task.kind === 'commitment'
  ) return null;
  const title = normalizedTitle(task.title);
  return title ? `hint:${title}` : null;
}

function mapRoadmapPriority(priority: string): number {
  if (priority === 'high') return 1;
  if (priority === 'medium') return 2;
  if (priority === 'low') return 3;
  throw new Error(`Unsupported roadmap priority: ${priority}`);
}

function mapPlannerPriority(priority: string): number {
  if (priority === 'high') return 1;
  if (priority === 'medium') return 2;
  if (priority === 'low') return 3;
  throw new Error(`Unsupported planner priority: ${priority}`);
}

function toTrackPriority(priority: string): TrackCandidate['priority'] {
  if (priority === 'high' || priority === 'medium' || priority === 'low') return priority;
  throw new Error(`Unsupported planner priority: ${priority}`);
}

function toPreferredWindow(window: string): TrackCandidate['preferredWindow'] {
  if (
    window === 'morning' ||
    window === 'afternoon' ||
    window === 'evening' ||
    window === 'night' ||
    window === 'any'
  ) return window;
  throw new Error(`Unsupported preferred window: ${window}`);
}

function mapDomainToProvince(domain: string): TaskProvince {
  switch (domain) {
    case 'faith':
    case 'personal':
    case 'wealth':
    case 'relationships':
    case 'work':
      return domain;
    case 'learning':
      return 'sk';
    case 'other':
      return 'roadmap';
    default:
      throw new Error(`Unsupported planner domain: ${domain}`);
  }
}

function toEngineSettings(settings: PlannerSettings): PlannerEngineSettings {
  return {
    wakeTime: settings.wakeTime,
    sleepTime: settings.sleepTime,
    breakMinutes: settings.breakMinutes,
    minSessionMinutes: settings.minSessionMinutes,
    slackPercent: settings.slackPercent,
    defaultTaskMinutes: settings.defaultTaskMinutes,
    preferredSessionMinutes: settings.preferredSessionMinutes,
    weekStart: settings.weekStart,
    stretchEnabled: settings.stretchEnabled,
    stretchCapPercent: settings.stretchCapPercent,
    maxDailyFocusMinutes: settings.maxDailyFocusMinutes,
  };
}

export function makeFlexibleCandidates(
  hints: ReturnType<typeof extractPendingTaskHints>,
  minimumSessionMinutes: number,
  prayerWindows?: {
    fajrEndMinute?: number;
    dhuhrStartMinute?: number;
    asrStartMinute?: number;
    maghribStartMinute?: number;
    ishaEndMinute?: number;
    sleepMinute?: number;
  }
): { candidates: FlexibleCandidate[]; provinceById: Map<string, TaskProvince> } {
  const candidates: FlexibleCandidate[] = [];
  const provinceById = new Map<string, TaskProvince>();
  hints.forEach((hint, index) => {
    if (hint.province === 'roadmap') return;
    const minutes = Object.prototype.hasOwnProperty.call(HINT_ESTIMATES, hint.label)
      ? HINT_ESTIMATES[hint.label]
      : minimumSessionMinutes;
    const id = `hint-${index + 1}`;
    const preferredWindow = preferredWindowForHintLabel(hint.label);
    candidates.push({
      id,
      title: hint.label,
      description: hint.reason,
      minutes,
      minSessionMinutes: Math.min(minutes, minimumSessionMinutes),
      preferredWindow,
      ...(hint.province === 'faith' &&
        preferredWindow === 'morning' &&
        prayerWindows?.fajrEndMinute !== undefined
        ? { preferredStartMinute: prayerWindows.fajrEndMinute }
        : {}),
      ...(hint.label === 'Morning adhkar' && {
        earliestStart: prayerWindows?.fajrEndMinute ?? 1440,
        latestEnd: prayerWindows?.dhuhrStartMinute ?? 0,
      }),
      ...(hint.label === 'Evening adhkar' && {
        earliestStart: prayerWindows?.asrStartMinute ?? 1440,
        latestEnd: prayerWindows?.maghribStartMinute ?? 0,
      }),
      ...(hint.label === 'Before-sleep adhkar' && {
        earliestStart: prayerWindows?.ishaEndMinute ?? 1440,
        latestEnd: prayerWindows?.sleepMinute ?? 0,
      }),
      ...(hint.label === 'Surah Al-Mulk' && {
        earliestStart: prayerWindows?.ishaEndMinute ?? 1440,
      }),
    });
    provinceById.set(id, hint.province);
  });
  return { candidates, provinceById };
}

function timeLabelFor(time: string, prayers: PrayerTimes): string {
  const minute = parseTimeToMinutes(time);
  if (minute === null) throw new RangeError(`Invalid planned time: ${time}`);
  const prayerMinutes = PRAYER_NAMES.map((name) => {
    const parsed = parseTimeToMinutes(prayers[name.toLowerCase() as keyof PrayerTimes]);
    if (parsed === null) throw new RangeError('Prayer times must all be valid HH:MM values');
    return parsed;
  });
  if (minute < prayerMinutes[0]) return 'Before Fajr';
  for (let index = 0; index < prayerMinutes.length - 1; index += 1) {
    if (minute < prayerMinutes[index + 1]) return `After ${PRAYER_NAMES[index]}`;
  }
  return 'After Isha';
}

function taskId(date: string, kind: string, stableKey: string, startTime: string): string {
  return `planner-${date}-${kind}-${encodeURIComponent(stableKey)}-${startTime.replace(':', '')}`;
}

function prayerTasks(
  date: string,
  settings: PlannerSettings,
  prayers: PrayerTimes,
  calculatedPrayerTimes: PrayerTimes = prayers
): ScheduledTask[] {
  return PRAYER_NAMES.map((name) => {
    const prayerTime = prayers[name.toLowerCase() as keyof PrayerTimes];
    const startMinute = parseTimeToMinutes(prayerTime);
    if (startMinute === null) throw new RangeError(`Invalid ${name} time`);
    const endTime = formatMinutesAsTime(Math.min(1440, startMinute + settings.prayerBlockMinutes));
    return {
      id: `planner-${date}-prayer-${name.toLowerCase()}`,
      time: prayerTime,
      timeLabel: name,
      province: 'faith',
      title: `Pray ${name}`,
      description: `${name} prayer`,
      priority: 1,
      type: 'prayer',
      status: 'pending',
      originalTime: null,
      visibleAfter: prayerTime,
      hideAfter: resolvePrayerHideAfter(name, prayers),
      onTimeUntil: resolvePrayerOnTimeUntil(name, calculatedPrayerTimes) ?? undefined,
      notifyAt: prayerTime,
      startTime: prayerTime,
      endTime,
      kind: 'prayer',
      source: 'planner',
      plannedMinutes: settings.prayerBlockMinutes,
    };
  });
}

function commitmentTasks(
  date: string,
  commitments: PlannerCommitmentRow[],
  cancelledIds: ReadonlySet<string>
): ScheduledTask[] {
  return commitmentsForDate(date, commitments, cancelledIds)
    .filter(({ cancelled }) => !cancelled)
    .map(({ commitment }) => {
      const description = [
        commitment.location ? `Location: ${commitment.location}` : null,
        commitment.notes,
      ].filter((part): part is string => Boolean(part)).join(' · ');
      const province: TaskProvince = commitment.kind === 'work'
        ? 'work'
        : commitment.kind === 'lecture'
          ? 'sk'
          : 'personal';
      return {
        id: `planner-${date}-commitment-${commitment.id}`,
        time: commitment.startTime,
        timeLabel: 'Commitment',
        province,
        title: commitment.title,
        description,
        priority: 1,
        type: 'task',
        status: 'pending',
        originalTime: null,
        visibleAfter: commitment.startTime,
        hideAfter: null,
        notifyAt: commitment.startTime,
        startTime: commitment.startTime,
        endTime: commitment.endTime,
        kind: 'commitment',
        source: 'planner',
        locked: true,
      };
    });
}

function sessionTask(
  date: string,
  session: ReturnType<typeof buildPlannerPlan>['sessions'][number],
  prayers: PrayerTimes,
  roadmapById: Map<string, RoadmapTask>,
  tracksById: Map<string, PlannerTrack>,
  hintsById: Map<string, TaskProvince>
): ScheduledTask {
  const roadmap = session.roadmapTaskId ? roadmapById.get(session.roadmapTaskId) : undefined;
  const track = session.trackId ? tracksById.get(session.trackId) : undefined;
  const flexibleId = session.kind === 'flexible'
    ? [...hintsById.keys()].find((id) => session.id.startsWith(`flexible-${id}-session-`))
    : undefined;
  const province = roadmap
    ? mapDomainToProvince(roadmap.domain)
    : track
      ? mapDomainToProvince(track.domain)
      : flexibleId
        ? hintsById.get(flexibleId)!
        : 'sk';
  const priority = roadmap
    ? mapRoadmapPriority(roadmap.priority)
    : track
      ? mapPlannerPriority(track.priority)
      : 2;
  const stableKey = session.roadmapTaskId ?? session.trackId ?? session.id;
  return {
    id: taskId(date, session.kind, `${stableKey}-${session.id}`, session.startTime),
    time: session.startTime,
    timeLabel: timeLabelFor(session.startTime, prayers),
    province,
    title: session.title,
    description: session.description,
    priority,
    type: 'task',
    status: 'pending',
    originalTime: null,
    visibleAfter: session.startTime,
    hideAfter: null,
    notifyAt: session.startTime,
    startTime: session.startTime,
    endTime: session.endTime,
    kind: session.kind,
    source: 'planner',
    ...(session.trackId ? { trackId: session.trackId } : {}),
    ...(session.roadmapTaskId ? { roadmapTaskId: session.roadmapTaskId } : {}),
    plannedMinutes: session.plannedMinutes,
    ...(session.title === 'Morning adhkar' && { href: '/faith/dhikr/morning' }),
    ...(session.title === 'Evening adhkar' && { href: '/faith/dhikr/evening' }),
    ...(session.title === 'Before-sleep adhkar' && { href: '/faith/dhikr/sleep' }),
    ...(session.extra ? { extra: true } : {}),
  };
}

function trackMinutesDone(rows: ScheduleHistoryRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    if (!Array.isArray(row.tasks)) throw new Error(`Schedule tasks for ${row.date} must be an array`);
    for (const value of row.tasks) {
      if (
        !isPlannerTask(value) ||
        value.source !== 'planner' ||
        value.status !== 'done' ||
        !value.trackId ||
        typeof value.plannedMinutes !== 'number' ||
        !Number.isFinite(value.plannedMinutes) ||
        value.plannedMinutes < 0
      ) continue;
      totals[value.trackId] = (totals[value.trackId] ?? 0) + value.plannedMinutes;
    }
  }
  return totals;
}

function toRoadmapCandidate(task: RoadmapTask): RoadmapTaskCandidate {
  if (!task.dueDate) throw new Error(`Roadmap task ${task.id} has no due date`);
  return {
    id: task.id,
    title: task.title,
    dueDate: task.dueDate,
    estimateMinutes: task.estimateMinutes,
    priority: mapRoadmapPriority(task.priority),
  };
}

export async function preparePlannerSchedule(
  params: PreparePlannerScheduleParams,
  dependencies: PlannerAdapterDependencies = defaultDependencies
): Promise<PreparePlannerScheduleResult> {
  const nowMinute = parseTimeToMinutes(params.now);
  if (nowMinute === null) throw new RangeError('now must be a valid HH:MM time');
  if (!params.settings.engineEnabled) throw new Error('Planner engine is disabled');

  const [existing, prayers] = await Promise.all([
    dependencies.getExistingTasks(params.userId, params.date),
    dependencies.getPrayerTimes(params.userId, params.date),
  ]);
  const prayerSource = prayers.lookupSource ?? 'default';
  const degraded = prayers.degraded ?? false;
  if (degraded && prayerSource === 'default') {
    return {
      error: 'prayer-times-unavailable',
      tasks: null,
      confirmationRequired: false,
      prayerSource: 'default',
      degraded: true,
    };
  }
  const hasDuplicate = params.date === todayPKT() && hasLegacyAiPrayerDuplicate(existing, prayers);
  if (hasDuplicate && !params.confirmedReplaceAi) {
    return { tasks: null, confirmationRequired: true, prayerSource, degraded, dropped: [] };
  }

  const weekOffset = (weekdayForDate(params.date) - params.settings.weekStart + 7) % 7;
  const weekStartDate = addCalendarDays(params.date, -weekOffset);
  const [commitments, exceptions, tracks, roadmapTasks, provinceRows, adhkarFlags, history] = await Promise.all([
    dependencies.listCommitments(params.userId),
    dependencies.listCommitmentExceptions(params.userId, params.date),
    dependencies.listTracks(params.userId),
    dependencies.listDueRoadmapTasks(params.userId, params.date),
    dependencies.listProvinceRows(params.userId),
    dependencies.getFaithAdhkarFlags(params.userId, params.date),
    dependencies.listScheduleHistory(params.userId, weekStartDate, params.date),
  ]);
  const cancelledIds = new Set(exceptions.map((exception) => exception.commitmentId));
  const fixedBlocks = buildFixedBlocks({
    date: params.date,
    settings: params.settings,
    prayers,
    commitments,
    cancelledCommitmentIds: cancelledIds,
  }).filter((block) => block.kind !== 'sleep');
  const weekday = weekdayForDate(params.date);
  const isFriday = weekday === 5;
  const isFastDay = weekday === 1 || weekday === 4;
  const hints = [
    ...extractPendingTaskHints(buildProvinceContext(provinceRows), { isFriday, isFastDay }),
    ...adhkarHintsForFlags(adhkarFlags),
  ];
  const prayerBlock = (prayer: keyof PrayerTimes) =>
    fixedBlocks.find((block) => block.kind === 'prayer' && block.prayer === prayer);
  const flexible = makeFlexibleCandidates(
    hints,
    params.settings.minSessionMinutes,
    {
      fajrEndMinute: prayerBlock('fajr')?.endMinute,
      dhuhrStartMinute: prayerBlock('dhuhr')?.startMinute,
      asrStartMinute: prayerBlock('asr')?.startMinute,
      maghribStartMinute: prayerBlock('maghrib')?.startMinute,
      ishaEndMinute: prayerBlock('isha')?.endMinute,
      sleepMinute: parseTimeToMinutes(params.settings.sleepTime) ?? undefined,
    }
  );
  const activeTracks = tracks.filter((track) => track.active);
  const roadmapById = new Map(roadmapTasks.map((task) => [task.id, task]));
  const tracksById = new Map(activeTracks.map((track) => [track.id, track]));
  const plan = buildPlannerPlan({
    date: params.date,
    nowMinute,
    settings: toEngineSettings(params.settings),
    fixedBlocks,
    roadmapTasks: roadmapTasks.map(toRoadmapCandidate),
    tracks: activeTracks.map((track) => ({
      id: track.id,
      title: track.title,
      weeklyTargetMinutes: track.weeklyTargetMinutes,
      minSessionMinutes: track.minSessionMinutes,
      maxSessionMinutes: track.maxSessionMinutes,
      maxPerDayMinutes: track.maxPerDayMinutes,
      preferredWindow: toPreferredWindow(track.preferredWindow),
      allowedWeekdays: track.allowedWeekdays,
      priority: toTrackPriority(track.priority),
    })),
    trackMinutesDone: trackMinutesDone(history),
    flexibleItems: flexible.candidates,
  });

  const planned = [
    ...prayerTasks(params.date, params.settings, prayers, prayers.calculatedTimes),
    ...commitmentTasks(params.date, commitments, cancelledIds),
    ...plan.sessions.map((session) =>
      sessionTask(params.date, session, prayers, roadmapById, tracksById, flexible.provinceById)
    ),
  ];
  const tasks = mergePlannerScheduleTasks({
    existing,
    planned,
    mode: params.mode,
    replaceLegacyAi: hasDuplicate && Boolean(params.confirmedReplaceAi),
  });
  return {
    tasks,
    confirmationRequired: false,
    taskCount: tasks.length,
    prayerSource,
    degraded,
    dropped: plan.dropped,
  };
}

export type RoadmapScheduleSyncAction = 'done' | 'skipped' | 'deleted';

export function applyRoadmapScheduleSync(
  tasks: ScheduledTask[],
  roadmapTaskId: string,
  action: RoadmapScheduleSyncAction
): ScheduledTask[] {
  if (action === 'deleted') {
    return tasks.filter((task) => !(
      task.source === 'planner' &&
      task.status === 'pending' &&
      task.roadmapTaskId === roadmapTaskId
    ));
  }
  return tasks.map((task) =>
    task.source === 'planner' &&
    task.status === 'pending' &&
    task.roadmapTaskId === roadmapTaskId
      ? { ...task, status: action }
      : task
  );
}

export function arePlannerRoadmapSessionsDone(
  tasks: ScheduledTask[],
  roadmapTaskId: string
): boolean {
  const sessions = tasks.filter(
    (task) => task.source === 'planner' && task.roadmapTaskId === roadmapTaskId
  );
  return sessions.length > 0 && sessions.every((task) => task.status === 'done');
}

export async function syncRoadmapTaskSchedule(
  userId: string,
  roadmapTaskId: string,
  action: RoadmapScheduleSyncAction
): Promise<void> {
  const rows = await db.select({
    date: dailySchedule.date,
    tasks: dailySchedule.tasks,
  }).from(dailySchedule).where(and(
    eq(dailySchedule.userId, userId),
    gte(dailySchedule.date, todayPKT())
  ));
  for (const row of rows) {
    if (!Array.isArray(row.tasks)) throw new Error(`Schedule tasks for ${row.date} must be an array`);
    const current = row.tasks as ScheduledTask[];
    const updated = applyRoadmapScheduleSync(current, roadmapTaskId, action);
    if (JSON.stringify(updated) === JSON.stringify(current)) continue;
    await db.update(dailySchedule).set({ tasks: updated }).where(and(
      eq(dailySchedule.userId, userId),
      eq(dailySchedule.date, row.date)
    ));
  }
}

export async function syncPlannerTaskToRoadmap(
  userId: string,
  roadmapTaskId: string
): Promise<void> {
  const [schedule] = await db.select({
    tasks: dailySchedule.tasks,
  }).from(dailySchedule).where(and(
    eq(dailySchedule.userId, userId),
    eq(dailySchedule.date, todayPKT())
  )).limit(1);
  if (!schedule || !Array.isArray(schedule.tasks)) {
    throw new Error("Today's schedule tasks could not be loaded for roadmap sync");
  }
  if (!arePlannerRoadmapSessionsDone(schedule.tasks as ScheduledTask[], roadmapTaskId)) return;

  const task = await getTask(userId, roadmapTaskId);
  if (!task) throw new Error('Linked roadmap task was not found for this user');
  if (task.status === 'done') return;
  const updated = await updateTask(userId, roadmapTaskId, { status: 'done' });
  if (!updated) throw new Error('Linked roadmap task could not be updated');
  await refreshRoadmapProvinceScore(userId);
}

export async function loadPlannerSettingsForUser(userId: string): Promise<PlannerSettings> {
  return getPlannerSettings(userId);
}
