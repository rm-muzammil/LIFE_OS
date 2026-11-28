import { NextResponse } from 'next/server';
import { db } from '@/db';
import { chatMessages, dailySchedule } from '@/db/schema';
import { eq, gte, and, desc, lte } from 'drizzle-orm';
import { todayPKT, nowPKT } from '@/lib/time';
import { computeVisibleTasks, sweepMissedPrayers } from '@/lib/scheduler';
import { addCalendarDays } from '@/lib/planner/time';
import { getPrayerTimesWithSource } from '@/lib/planner/prayer';
import { getApiUserId } from '@/lib/auth';
import { getDailyLog } from '@/lib/faith/daily-log';
import { isFaithScheduleTaskDone } from '@/lib/faith/schedule-link';
import type { ScheduledTask } from '@/lib/types';

export const dynamic = 'force-dynamic';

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
        { date, exists: false, tasks: [], visible: [], missed: [], upcoming: [], done: [] },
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
    const { visible, missed, upcoming, done, skipped, commitments } = computeVisibleTasks(tasks, now);
    const plannerMode = tasks.some((task) => task.source === 'planner');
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
      const prayerTimes = Object.fromEntries(
        tasks
          .filter((task) => task.kind === 'prayer')
          .map((task) => [task.timeLabel.toLowerCase(), task.time])
      );
      Object.assign(response, {
        plannerMode: true,
        skipped,
        commitments,
        notes: recentNotes.reverse(),
        prayerSource: prayerResult.lookupSource,
        degraded: prayerResult.degraded,
        ...(Object.keys(prayerTimes).length === 5 ? { prayerTimes } : {}),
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
