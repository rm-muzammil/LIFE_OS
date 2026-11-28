import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { prayerTimes } from '@/db/schema';
import { isPlannerDate, weekdayForDate } from '@/lib/planner/time';
import {
  DEFAULT_PLANNER_SETTINGS,
  type PlannerSettings,
  type PrayerSource,
  type PrayerTimes,
  type PrayerTimesResult,
} from '@/lib/planner/types';
import {
  cachePrayerTimes,
  getCachedPrayerTimes,
  getPlannerSettings,
} from '@/lib/planner/repo';

const DEFAULT_PRAYER_TIMES: PrayerTimes = {
  fajr: '05:20',
  dhuhr: '13:00',
  asr: '16:45',
  maghrib: '19:30',
  isha: '21:00',
};

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;

interface AladhanPayload {
  data?: {
    timings?: Partial<Record<'Fajr' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha', string>>;
  };
}

interface PrayerCandidate {
  times: PrayerTimes;
  source: PrayerSource;
  degraded: boolean;
}

export type PrayerTimesLookupSource = PrayerSource | 'cache';

export interface PlannerPrayerTimesResult extends PrayerTimesResult {
  lookupSource: PrayerTimesLookupSource;
}

const PRAYER_OFFSET_SETTINGS = {
  fajr: 'fajrOffsetMinutes',
  dhuhr: 'dhuhrOffsetMinutes',
  asr: 'asrOffsetMinutes',
  maghrib: 'maghribOffsetMinutes',
  isha: 'ishaOffsetMinutes',
} as const;

function formatClampedMinutes(minutes: number): string {
  const clamped = Math.min(1439, Math.max(0, minutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function applyPrayerOffsets(
  times: PrayerTimes,
  settings: PlannerSettings
): { times: PrayerTimes; adjusted: boolean } {
  const adjustedTimes = { ...times };
  let adjusted = false;
  for (const key of PRAYER_KEYS) {
    const [hour, minute] = times[key].split(':').map(Number);
    const offset = settings[PRAYER_OFFSET_SETTINGS[key]];
    const value = formatClampedMinutes(hour * 60 + minute + offset);
    adjustedTimes[key] = value;
    adjusted ||= value !== times[key];
  }
  return { times: adjustedTimes, adjusted };
}

export interface PrayerTimesDependencies {
  getSettings(userId: string): Promise<PlannerSettings>;
  getCached(userId: string, date: string): Promise<{
    times: unknown;
    source: PrayerSource;
  } | null>;
  getManual(userId: string): Promise<unknown>;
  cacheTimes(userId: string, date: string, times: PrayerTimes): Promise<void>;
  fetchAuto(date: string, settings: PlannerSettings): Promise<unknown>;
}

export function isPrayerTimes(value: unknown): value is PrayerTimes {
  if (typeof value !== 'object' || value === null) return false;
  const times = value as Record<string, unknown>;
  return PRAYER_KEYS.every((key) => {
    const time = times[key];
    return typeof time === 'string' && TIME_PATTERN.test(time);
  });
}

function validCandidate(value: unknown, source: PrayerSource): PrayerCandidate | null {
  return isPrayerTimes(value) ? { times: value, source, degraded: false } : null;
}

export async function resolvePrayerTimes(
  params: {
    settings: PlannerSettings;
    cached: { times: unknown; source: PrayerSource } | null;
    manual: unknown;
  },
  fetchAuto: () => Promise<unknown>
): Promise<PrayerCandidate> {
  const automaticConfigured =
    params.settings.prayerAuto &&
    Boolean(params.settings.prayerCity?.trim()) &&
    Boolean(params.settings.prayerCountry?.trim());

  if (automaticConfigured && params.cached?.source === 'auto') {
    const cachedAuto = validCandidate(params.cached.times, 'auto');
    if (cachedAuto) return { ...cachedAuto, degraded: false };
  }

  let degraded = false;
  if (automaticConfigured) {
    try {
      const automatic = validCandidate(await fetchAuto(), 'auto');
      if (automatic) return automatic;
      degraded = true;
      console.error('Planner Aladhan response was invalid; using prayer-time fallback');
    } catch {
      degraded = true;
      console.error('Planner Aladhan lookup failed; using prayer-time fallback');
    }
  }

  const manual = validCandidate(params.manual, 'manual');
  if (manual) return { ...manual, degraded };

  return { times: DEFAULT_PRAYER_TIMES, source: 'default', degraded };
}

async function fetchAladhanTimes(
  date: string,
  settings: PlannerSettings
): Promise<PrayerTimes | null> {
  const [year, month, day] = date.split('-');
  const requestDate = `${day}-${month}-${year}`;
  const query = new URLSearchParams({
    city: settings.prayerCity!.trim(),
    country: settings.prayerCountry!.trim(),
    method: String(settings.prayerMethod),
    school: String(settings.prayerAsrSchool),
  });
  const url = `https://api.aladhan.com/v1/timingsByCity/${requestDate}?${query.toString()}`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
      if (!response.ok) continue;
      const payload = (await response.json()) as AladhanPayload;
      const timings = payload.data?.timings;
      const parsed = timings
        ? Object.fromEntries(PRAYER_KEYS.map((key) => {
            const name = key[0].toUpperCase() + key.slice(1) as
              'Fajr' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha';
            const raw = timings[name];
            const withoutSuffix = typeof raw === 'string' ? raw.trim().split(/\s+/)[0] : '';
            return [key, withoutSuffix];
          }))
        : null;
      if (isPrayerTimes(parsed)) return parsed;
    } catch {
      if (attempt === 1) console.error('Planner Aladhan request failed after retry');
    }
  }
  return null;
}

function isFriday(date: string): boolean {
  return isPlannerDate(date) && weekdayForDate(date) === 5;
}

function defaultSettings(userId: string): PlannerSettings {
  return { ...DEFAULT_PLANNER_SETTINGS, userId };
}

const prayerTimesDependencies: PrayerTimesDependencies = {
  async getSettings(userId) {
    return getPlannerSettings(userId);
  },
  async getCached(userId, date) {
    const row = await getCachedPrayerTimes(userId, date);
    return row ? { times: row, source: row.source as PrayerSource } : null;
  },
  async getManual(userId) {
    const [row] = await db.select({
      fajr: prayerTimes.fajr,
      dhuhr: prayerTimes.dhuhr,
      asr: prayerTimes.asr,
      maghrib: prayerTimes.maghrib,
      isha: prayerTimes.isha,
    }).from(prayerTimes)
      .where(eq(prayerTimes.userId, userId))
      .limit(1);
    return row ?? null;
  },
  async cacheTimes(userId, date, times) {
    await cachePrayerTimes(userId, date, times, 'auto');
  },
  fetchAuto: fetchAladhanTimes,
};

async function retryRead<T>(
  name: string,
  operation: () => Promise<T>,
  fallback: T
): Promise<{ value: T; degraded: boolean }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { value: await operation(), degraded: false };
    } catch {
      if (attempt === 1) {
        console.error(`Planner ${name} failed after retry`);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
  return { value: fallback, degraded: true };
}

export async function getPrayerTimesWithSource(
  userId: string,
  date: string,
  dependencies: PrayerTimesDependencies = prayerTimesDependencies
): Promise<PlannerPrayerTimesResult> {
  let settings = defaultSettings(userId);
  let degraded = false;

  if (!isPlannerDate(date)) {
    return {
      ...DEFAULT_PRAYER_TIMES,
      calculatedTimes: DEFAULT_PRAYER_TIMES,
      source: 'default',
      lookupSource: 'default',
      adjusted: false,
      isFriday: false,
      degraded: false,
    };
  }

  const settingsRead = await retryRead(
    'settings lookup',
    () => dependencies.getSettings(userId),
    defaultSettings(userId)
  );
  settings = settingsRead.value;
  degraded ||= settingsRead.degraded;

  const cachedRead = await retryRead(
    'prayer cache lookup',
    () => dependencies.getCached(userId, date),
    null
  );
  degraded ||= cachedRead.degraded;

  const manualRead = await retryRead(
    'manual prayer-time lookup',
    () => dependencies.getManual(userId),
    null
  );
  const manual = isPrayerTimes(manualRead.value) ? manualRead.value : null;
  degraded ||= manualRead.degraded;

  const cached = cachedRead.value;
  const usedCache = Boolean(
    settings.prayerAuto &&
    settings.prayerCity?.trim() &&
    settings.prayerCountry?.trim() &&
    cached?.source === 'auto' &&
    isPrayerTimes(cached.times)
  );
  const chosen = await resolvePrayerTimes({
    settings,
    cached,
    manual,
  }, () => dependencies.fetchAuto(date, settings));

  const lookupSource: PrayerTimesLookupSource =
    usedCache && chosen.source === 'auto' ? 'cache' : chosen.source;
  if (chosen.source === 'auto' && !usedCache) {
    try {
      await dependencies.cacheTimes(userId, date, chosen.times);
    } catch {
      console.error('Planner prayer cache write failed');
    }
  }

  const calculatedTimes = chosen.times;
  const autoAdjusted = chosen.source === 'auto'
    ? applyPrayerOffsets(calculatedTimes, settings)
    : { times: calculatedTimes, adjusted: false };
  return {
    ...autoAdjusted.times,
    calculatedTimes,
    source: chosen.source,
    lookupSource,
    adjusted: autoAdjusted.adjusted,
    isFriday: isFriday(date),
    degraded: degraded || chosen.degraded,
  };
}

export async function getPrayerTimes(userId: string, date: string): Promise<PrayerTimesResult> {
  const { lookupSource: _lookupSource, ...result } = await getPrayerTimesWithSource(userId, date);
  return result;
}
