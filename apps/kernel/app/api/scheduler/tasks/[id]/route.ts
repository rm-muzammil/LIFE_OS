import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { dailySchedule } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { todayPKT, nowPKT } from '@/lib/time';
import { rescheduleTask } from '@/lib/scheduler';
import { syncPlannerTaskToRoadmap } from '@/lib/planner/adapter';
import { getApiUserId } from '@/lib/auth';
import { getDailyLog, defaultDailyLog, saveDailyLog } from '@/lib/faith/daily-log';
import {
  getHrefAdhkarDoneGuardResult,
  isFaithScheduleTaskDone,
  isPrayerScheduleTask,
  mapScheduledTaskToFaithChanges,
  prepareFaithDailyLogUpdate,
  prepareScheduledTaskStatus,
} from '@/lib/faith/schedule-link';
import { getPrayerTimesWithSource } from '@/lib/planner/prayer';
import { refreshInternalProvince } from '@/lib/internal-provinces';
import type { FaithDailyLogInput } from '@/lib/faith/daily-log';
import type { ScheduledTask, TaskStatus } from '@/lib/types';
import type { FaithDailyLog } from '@/db/schema';

export const dynamic = 'force-dynamic';

interface PatchBody {
  status: TaskStatus;
}

function toDailyLogInput(row: FaithDailyLog | null, date: string): FaithDailyLogInput {
  if (!row) return defaultDailyLog(date);
  const {
    id: _id,
    userId: _userId,
    finalScore: _finalScore,
    rawScore: _rawScore,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...input
  } = row;
  return input;
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const userId = await getApiUserId();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await req.json()) as PatchBody;
    if (!['done', 'missed', 'pending', 'rescheduled', 'skipped'].includes(body.status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    const date = todayPKT();
    const rows = await db
      .select()
      .from(dailySchedule)
      .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)))
      .limit(1);
    if (!rows[0]) {
      return NextResponse.json({ error: 'No schedule for today' }, { status: 404 });
    }

    const tasks = (rows[0].tasks as ScheduledTask[]) ?? [];
    const idx = tasks.findIndex((t) => t.id === params.id);
    if (idx === -1) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const task = tasks[idx];
    if (task.locked || task.kind === 'commitment') {
      return NextResponse.json({ error: 'This schedule item is not actionable' }, { status: 409 });
    }
    if (getHrefAdhkarDoneGuardResult(task, body.status, null) === 'reject') {
      let faithLog: FaithDailyLog | null;
      try {
        faithLog = await getDailyLog(userId, date);
      } catch (err) {
        console.error('scheduler/tasks PATCH Faith log lookup failed', err);
        return NextResponse.json({ error: 'Internal error' }, { status: 500 });
      }
      const guardResult = getHrefAdhkarDoneGuardResult(task, body.status, toDailyLogInput(faithLog, date));
      if (guardResult === 'reject') {
        return NextResponse.json(
          { error: 'Open the Dhikr page to complete this item' },
          { status: 409 }
        );
      }
      if (guardResult === 'noop') return NextResponse.json({ task, faithSync: 'n/a' });
    }

    const now = nowPKT();
    const faithChanges = mapScheduledTaskToFaithChanges(task);
    let faithLog: FaithDailyLog | null = null;
    let faithLogReadFailed = false;
    const statusCanChangeFaith = body.status === 'done' ||
      body.status === 'pending' ||
      body.status === 'skipped' ||
      body.status === 'missed';
    if (faithChanges && statusCanChangeFaith) {
      try {
        faithLog = await getDailyLog(userId, date);
      } catch {
        faithLogReadFailed = true;
        console.error('scheduler/tasks PATCH Faith log lookup failed');
      }
    }
    const currentlyDone = task.status === 'done' || isFaithScheduleTaskDone(task, faithLog);
    const undoingDone =
      currentlyDone &&
      (body.status === 'pending' || body.status === 'skipped' || body.status === 'missed');
    let calculatedPrayerTimes: Awaited<ReturnType<typeof getPrayerTimesWithSource>>['calculatedTimes'] | undefined;
    if (body.status === 'done' && isPrayerScheduleTask(task)) {
      try {
        calculatedPrayerTimes = (await getPrayerTimesWithSource(userId, date)).calculatedTimes;
      } catch {
        console.error('scheduler/tasks PATCH prayer time lookup failed');
      }
    }
    let updated = prepareScheduledTaskStatus(
      task,
      body.status,
      now,
      currentlyDone || faithLogReadFailed,
      calculatedPrayerTimes
    );
    if (body.status === 'missed' && !isPrayerScheduleTask(task)) {
      // Non-prayer misses get rescheduled per spec rule 5, not left as "missed".
      updated = rescheduleTask(updated, now);
    }

    const newTasks = [...tasks];
    newTasks[idx] = updated;

    await db
      .update(dailySchedule)
      .set({ tasks: newTasks })
      .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)));

    let faithSync: 'ok' | 'failed' | 'n/a' =
      faithLogReadFailed && faithChanges && statusCanChangeFaith ? 'failed' : 'n/a';
    if (faithChanges && !faithLogReadFailed && (body.status === 'done' || undoingDone)) {
      faithSync = 'ok';
      let faithLogSaved = false;
      try {
        const input = toDailyLogInput(faithLog, date);
        const sync = prepareFaithDailyLogUpdate(
          task,
          updated,
          input,
          body.status,
          currentlyDone
        );
        if (JSON.stringify(sync.task) !== JSON.stringify(updated)) {
          updated = sync.task;
          newTasks[idx] = updated;
          await db
            .update(dailySchedule)
            .set({ tasks: newTasks })
            .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)));
        }
        if (sync.shouldSync) {
          await saveDailyLog(userId, sync.input);
          faithLogSaved = true;
          await refreshInternalProvince(userId, 'faith');
        }
      } catch {
        faithSync = 'failed';
        console.error('scheduler/tasks PATCH Faith sync failed');
        if (!faithLogSaved && updated.onTimeCounted && !task.onTimeCounted) {
          delete updated.onTimeCounted;
          newTasks[idx] = updated;
          try {
            await db
              .update(dailySchedule)
              .set({ tasks: newTasks })
              .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)));
          } catch {
            console.error('scheduler/tasks PATCH on_time marker cleanup failed');
          }
        }
      }
    }

    if (
      task.source === 'planner' &&
      task.roadmapTaskId &&
      body.status === 'done'
    ) {
      try {
        await syncPlannerTaskToRoadmap(userId, task.roadmapTaskId);
      } catch (err) {
        console.error('scheduler/tasks PATCH roadmap sync failed', err);
      }
    }

    return NextResponse.json({ task: updated, faithSync });
  } catch (err) {
    console.error('scheduler/tasks PATCH error', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
