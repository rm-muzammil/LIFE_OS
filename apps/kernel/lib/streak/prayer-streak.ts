import { addCalendarDays, weekdayForDate } from '@/lib/planner/time';

export const PRAYER_FIELDS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type PrayerField = (typeof PRAYER_FIELDS)[number];

export interface PrayerLog {
  date: string;
  fajr: boolean;
  dhuhr: boolean;
  asr: boolean;
  maghrib: boolean;
  isha: boolean;
}

export type HistoricalStreakStatus = 'qualified' | 'frozen' | 'missed';
export type WeekdayName = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export interface StreakWeekDay {
  date: string;
  weekday: WeekdayName;
  status: HistoricalStreakStatus | 'today' | 'upcoming';
}

export interface PrayerStreakResult {
  current: number;
  longest: number;
  freezeBalance: number;
  qualifiedSinceFreeze: number;
  todayQualified: boolean;
  todayPrayersDone: number;
  usedToday: boolean;
  week: StreakWeekDay[];
  historicalDays: Record<string, HistoricalStreakStatus>;
}

interface SimulationState {
  current: number;
  longest: number;
  freezeBalance: number;
  qualifiedSinceFreeze: number;
}

const WEEKDAY_NAMES: readonly WeekdayName[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function prayersDone(log: PrayerLog | undefined): number {
  if (!log) return 0;
  return PRAYER_FIELDS.reduce((count, field) => count + Number(log[field] === true), 0);
}

function processFinishedDay(
  state: Readonly<SimulationState>,
  qualified: boolean
): { state: SimulationState; status: HistoricalStreakStatus } {
  if (qualified) {
    const current = state.current + 1;
    let freezeBalance = state.freezeBalance;
    let qualifiedSinceFreeze = state.qualifiedSinceFreeze;
    if (freezeBalance < 2) {
      qualifiedSinceFreeze += 1;
      if (qualifiedSinceFreeze === 7) {
        freezeBalance += 1;
        qualifiedSinceFreeze = 0;
      }
    } else {
      qualifiedSinceFreeze = 0;
    }
    return {
      state: {
        current,
        longest: Math.max(state.longest, current),
        freezeBalance,
        qualifiedSinceFreeze,
      },
      status: 'qualified',
    };
  }

  if (state.freezeBalance > 0) {
    return {
      state: { ...state, freezeBalance: state.freezeBalance - 1 },
      status: 'frozen',
    };
  }

  return {
    state: { ...state, current: 0, qualifiedSinceFreeze: 0 },
    status: 'missed',
  };
}

export function calculatePrayerStreak(logs: readonly PrayerLog[], today: string): PrayerStreakResult {
  const rows = [...logs]
    .filter((log) => log.date <= today)
    .sort((left, right) => left.date.localeCompare(right.date));
  const rowsByDate = new Map(rows.map((log) => [log.date, log]));
  let state: SimulationState = {
    current: 0,
    longest: 0,
    freezeBalance: 0,
    qualifiedSinceFreeze: 0,
  };
  const historicalDays: Record<string, HistoricalStreakStatus> = {};

  if (rows.length > 0) {
    const yesterday = addCalendarDays(today, -1);
    let date = rows[0].date;
    while (date <= yesterday) {
      const log = rowsByDate.get(date);
      const processed = processFinishedDay(state, prayersDone(log) === PRAYER_FIELDS.length);
      state = processed.state;
      historicalDays[date] = processed.status;
      date = addCalendarDays(date, 1);
    }
  }

  const todayRow = rowsByDate.get(today);
  const todayPrayersDone = prayersDone(todayRow);
  const todayQualified = todayPrayersDone === PRAYER_FIELDS.length;
  const yesterday = addCalendarDays(today, -1);
  const daysSinceMonday = (weekdayForDate(today) + 6) % 7;
  const weekStart = addCalendarDays(today, -daysSinceMonday);
  const week = Array.from({ length: 7 }, (_, index): StreakWeekDay => {
    const date = addCalendarDays(weekStart, index);
    const weekday = WEEKDAY_NAMES[weekdayForDate(date)];
    if (date === today) {
      return { date, weekday, status: todayQualified ? 'qualified' : 'today' };
    }
    if (date > today) return { date, weekday, status: 'upcoming' };
    return { date, weekday, status: historicalDays[date] ?? 'missed' };
  });

  return {
    current: state.current + Number(todayQualified),
    longest: Math.max(state.longest, state.current + Number(todayQualified)),
    freezeBalance: state.freezeBalance,
    qualifiedSinceFreeze: state.qualifiedSinceFreeze,
    todayQualified,
    todayPrayersDone,
    usedToday: historicalDays[yesterday] === 'frozen',
    week,
    historicalDays,
  };
}
