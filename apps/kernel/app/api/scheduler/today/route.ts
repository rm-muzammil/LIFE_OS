import { NextResponse } from 'next/server';
import { db } from '@/db';
import { chatMessages, dailySchedule } from '@/db/schema';
import { eq, gte, and, desc, lte } from 'drizzle-orm';
import { todayPKT, nowPKT } from '@/lib/time';
import {
  computePlannerVisibleTasks,
  computeVisibleTasks,
  sweepMissedPrayers,
} from '@/lib/scheduler';
import { addCalendarDays } from '@/lib/planner/time';
import { getPrayerTimesWithSource } from '@/lib/planner/prayer';
import { getApiUserId } from '@/lib/auth';
import { getDailyLog } from '@/lib/faith/daily-log';
import { isFaithScheduleTaskDone } from '@/lib/faith/schedule-link';
import type { ScheduledTask } from '@/lib/types';

export const dynamic = 'force-dynamic';

const PRAYER_NAMES = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
type PrayerName = (typeof PRAYER_NAMES)[number];

function prayerNameForTask(task: ScheduledTask): PrayerName | null {
  if (task.type !== 'prayer' && task.kind !== 'prayer') return null;
  const label = task.timeLabel.trim().toLowerCase();
  const prayerLabel = PRAYER_NAMES.find((name) => name === label);
  if (prayerLabel) return prayerLabel;
  const title = /^pray\s+(fajr|dhuhr|asr|maghrib|isha)$/i.exec(task.title.trim());
  return title
    ? PRAYER_NAMES.find((name) => name === title[1].toLowerCase()) ?? null
    : null;
}

function getTaskPrayerTimes(tasks: ScheduledTask[]): Partial<Record<PrayerName, string>> {
  const times: Partial<Record<PrayerName, string>> = {};
  for (const task of tasks) {
    const name = prayerNameForTask(task);
    if (name && !times[name]) times[name] = task.time;
  }
  return times;
}

function getCurrentPrayerWindow(
  prayerTimes: Partial<Record<PrayerName, string>>,
  now: Date
): string | null {
  if (!PRAYER_NAMES.every((name) => prayerTimes[name])) return null;
  const minute = now.getHours() * 60 + now.getMinutes();
  const prayerMinutes = PRAYER_NAMES.map((name) => {
    const [hour, mins] = prayerTimes[name]!.split(':').map(Number);
    return hour * 60 + mins;
  });
  if (minute < prayerMinutes[0]) return 'Before Fajr';
  for (let index = 0; index < prayerMinutes.length - 1; index += 1) {
    if (minute < prayerMinutes[index + 1]) {
      const current = PRAYER_NAMES[index];
      const next = PRAYER_NAMES[index + 1];
      return `${current[0].toUpperCase()}${current.slice(1)} → ${next[0].toUpperCase()}${next.slice(1)}`;
    }
  }
  return 'After Isha';
}

// `prayerTimes` is always present as a partial map; it can be empty when
// today's schedule has no prayer entries, in which case currentPrayerWindow is null.
export async function GET() {
  try {
    const userId = await getApiUserId();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const date = todayPKT();
    const rows = await db
      .select()
      .from(dailySchedule)
      .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)))
      .limit(1);

    if (!rows[0]) {
      return NextResponse.json(
        {
          date,
          exists: false,
          tasks: [],
          visible: [],
          missed: [],
          upcoming: [],
          done: [],
          prayerTimes: {},
          currentPrayerWindow: null,
        },
        { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
      );
    }

    const row = rows[0];
    const now = nowPKT();
    let tasks = (row.tasks as ScheduledTask[]) ?? [];

    // Sweep any prayer whose window has silently closed since last view.
    const sweptTasks = sweepMissedPrayers(tasks, now);
    if (JSON.stringify(sweptTasks) !== JSON.stringify(tasks)) {
      tasks = sweptTasks;
      await db
        .update(dailySchedule)
        .set({ tasks })
        .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)));
    }

    const storedTasks = tasks;
    const faithLog = await getDailyLog(userId, date);
    tasks = storedTasks.map((task) =>
      isFaithScheduleTaskDone(task, faithLog) ? { ...task, status: 'done' as const } : task
    );
    const plannerMode = tasks.some((task) => task.source === 'planner');
    const partitions = plannerMode
      ? computePlannerVisibleTasks(tasks, now)
      : computeVisibleTasks(tasks, now);
    const { visible, missed, upcoming, done, skipped, commitments } = partitions;
    const prayerTimes = getTaskPrayerTimes(tasks);
    const response: Record<string, unknown> = {
      date,
      exists: true,
      status: row.status,
      generationError: row.generationError,
      generatedAt: row.generatedAt.toISOString(),
      tasks,
      visible,
      missed,
      upcoming,
      done,
      prayerTimes,
      currentPrayerWindow: getCurrentPrayerWindow(prayerTimes, now),
    };

    if (plannerMode) {
      const [recentNotes, prayerResult] = await Promise.all([
        db.select({
          id: chatMessages.id,
          role: chatMessages.role,
          content: chatMessages.content,
          date: chatMessages.date,
        }).from(chatMessages).where(and(
          eq(chatMessages.userId, userId),
          gte(chatMessages.date, addCalendarDays(date, -7)),
          lte(chatMessages.date, date),
          eq(chatMessages.feedsSchedule, true)
        )).orderBy(desc(chatMessages.createdAt)).limit(50),
        getPrayerTimesWithSource(userId, date),
      ]);
      Object.assign(response, {
        plannerMode: true,
        skipped,
        commitments,
        notes: recentNotes.reverse(),
        prayerSource: prayerResult.lookupSource,
        degraded: prayerResult.degraded,
      });
    }

    return NextResponse.json(
      response,
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  } catch (err) {
    console.error('scheduler/today GET error', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
