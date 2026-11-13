import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { dailySchedule } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { todayPKT, nowPKT } from '@/lib/time';
import { rescheduleTask } from '@/lib/scheduler';
import { syncPlannerTaskToRoadmap } from '@/lib/planner/adapter';
import { getApiUserId } from '@/lib/auth';
import type { ScheduledTask, TaskStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

interface PatchBody {
  status: TaskStatus;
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
    let updated: ScheduledTask;

    if (body.status === 'missed' && task.type !== 'prayer') {
      // Non-prayer misses get rescheduled per spec rule 5, not left as "missed".
      updated = rescheduleTask(task, nowPKT());
    } else {
      updated = { ...task, status: body.status };
    }

    const newTasks = [...tasks];
    newTasks[idx] = updated;

    await db
      .update(dailySchedule)
      .set({ tasks: newTasks })
      .where(and(eq(dailySchedule.userId, userId), eq(dailySchedule.date, date)));

    if (
      task.source === 'planner' &&
      task.roadmapTaskId &&
      (body.status === 'done' || body.status === 'skipped')
    ) {
      try {
        await syncPlannerTaskToRoadmap(userId, task.roadmapTaskId, body.status);
      } catch (err) {
        console.error('scheduler/tasks PATCH roadmap sync failed', err);
      }
    }

    return NextResponse.json({ task: updated });
  } catch (err) {
    console.error('scheduler/tasks PATCH error', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
