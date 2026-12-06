import type { ScheduledTask } from '@/lib/types';

export interface DashboardTodayGroups {
  nowAndNext: ScheduledTask[];
  earlier: ScheduledTask[];
  completed: ScheduledTask[];
}

function minuteOfDay(value: string | undefined): number | null {
  if (!value || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function taskStart(task: ScheduledTask): number | null {
  return minuteOfDay(task.startTime ?? task.time);
}

function taskEnd(task: ScheduledTask): number | null {
  const explicitEnd = minuteOfDay(task.endTime);
  if (explicitEnd !== null) return explicitEnd;
  const start = taskStart(task);
  return start !== null && task.plannedMinutes
    ? Math.min(1440, start + task.plannedMinutes)
    : null;
}

function byStartTime(first: ScheduledTask, second: ScheduledTask): number {
  return (taskStart(first) ?? Number.MAX_SAFE_INTEGER) -
    (taskStart(second) ?? Number.MAX_SAFE_INTEGER) ||
    first.id.localeCompare(second.id);
}

export function getDashboardTodayGroups(
  tasks: ScheduledTask[],
  nowMinute: number
): DashboardTodayGroups {
  const actionable = tasks.filter((task) =>
    task.kind !== 'commitment' && !task.locked
  );
  const pending = actionable.filter((task) =>
    task.status === 'pending' || task.status === 'rescheduled'
  );
  const active = pending
    .filter((task) => {
      const start = taskStart(task);
      const end = taskEnd(task);
      return start !== null && end !== null && start <= nowMinute && nowMinute < end;
    })
    .sort(byStartTime);
  const upcoming = pending
    .filter((task) => {
      const start = taskStart(task);
      const end = taskEnd(task);
      return start !== null && start > nowMinute && (end === null || end > nowMinute);
    })
    .sort(byStartTime)
    .slice(0, 2);
  const earlier = pending
    .filter((task) => {
      const end = taskEnd(task);
      return end !== null && end <= nowMinute;
    })
    .sort(byStartTime);
  const completed = actionable
    .filter((task) => task.status === 'done')
    .sort(byStartTime);

  return {
    nowAndNext: [...active, ...upcoming].slice(0, 5),
    earlier,
    completed,
  };
}
