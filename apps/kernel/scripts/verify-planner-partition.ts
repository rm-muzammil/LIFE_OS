import assert from 'node:assert/strict';
import { computePlannerVisibleTasks } from '@/lib/scheduler';
import type { ScheduledTask } from '@/lib/types';

function task(
  id: string,
  status: ScheduledTask['status'] = 'pending',
  overrides: Partial<ScheduledTask> = {}
): ScheduledTask {
  return {
    id,
    time: '04:00',
    timeLabel: id,
    province: 'personal',
    title: id,
    description: '',
    priority: 1,
    type: 'task',
    status,
    originalTime: null,
    visibleAfter: '00:00',
    hideAfter: null,
    notifyAt: '04:00',
    ...overrides,
  };
}

function formatTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

const scenarios = [
  { name: 'early morning', hour: 5, minute: 30 },
  { name: 'midday', hour: 13, minute: 15 },
  { name: 'after Isha', hour: 22, minute: 15 },
];

for (const scenario of scenarios) {
  const now = new Date(2026, 0, 1, scenario.hour, scenario.minute);
  const nowMinute = scenario.hour * 60 + scenario.minute;
  const futureStart = formatTime(nowMinute + 30);
  const futureEnd = formatTime(nowMinute + 45);
  const tasks: ScheduledTask[] = [
    ...Array.from({ length: 5 }, (_, index) =>
      task(`${scenario.name}-visible-${index}`, 'pending', {
        priority: index + 1,
        startTime: '03:00',
        endTime: '04:00',
      })
    ),
    task(`${scenario.name}-overdue-hidden`, 'pending', {
      visibleAfter: '00:00',
      hideAfter: '01:00',
      startTime: '03:00',
      endTime: '04:00',
    }),
    task(`${scenario.name}-rescheduled-visible`, 'rescheduled'),
    task(`${scenario.name}-future`, 'pending', {
      visibleAfter: futureStart,
      startTime: futureStart,
      endTime: futureEnd,
    }),
    task(`${scenario.name}-rescheduled-future`, 'rescheduled', {
      visibleAfter: futureStart,
    }),
    task(`${scenario.name}-missed`, 'missed'),
    task(`${scenario.name}-done`, 'done'),
    task(`${scenario.name}-skipped`, 'skipped'),
    task(`${scenario.name}-commitment`, 'pending', {
      kind: 'commitment',
      locked: true,
    }),
    task(`${scenario.name}-locked-pending`, 'pending', { locked: true }),
    task(`${scenario.name}-locked-done`, 'done', { locked: true }),
  ];

  const partitions = computePlannerVisibleTasks(tasks, now);
  const partitionedTasks = [
    ...partitions.visible,
    ...partitions.upcoming,
    ...partitions.missed,
    ...partitions.done,
    ...partitions.skipped,
    ...partitions.commitments,
  ];
  const partitionedIds = partitionedTasks.map(({ id }) => id);
  const eligibleTasks = tasks.filter(
    (item) => item.kind === 'commitment' || !item.locked
  );
  const pendingDueIds = tasks
    .filter(
      (item) =>
        !item.locked &&
        item.kind !== 'commitment' &&
        (item.status === 'pending' || item.status === 'rescheduled') &&
        item.visibleAfter <= formatTime(nowMinute)
    )
    .filter((item) => item.status === 'pending')
    .map(({ id }) => id);
  const countsById = new Map<string, number>();
  for (const id of partitionedIds) countsById.set(id, (countsById.get(id) ?? 0) + 1);

  assert.equal(pendingDueIds.length, 6);
  assert.equal(partitions.visible.length, 7);
  assert.ok(pendingDueIds.every((id) => partitions.visible.some((item) => item.id === id)));
  assert.ok(partitions.visible.some((item) => item.id.endsWith('-overdue-hidden')));
  assert.equal(partitions.upcoming.length, 2);
  assert.ok(partitions.upcoming.some((item) => item.id.endsWith('-future')));
  assert.ok(partitions.upcoming.some((item) => item.id.endsWith('-rescheduled-future')));
  assert.equal(partitions.missed[0]?.id, `${scenario.name}-missed`);
  assert.equal(partitions.done[0]?.id, `${scenario.name}-done`);
  assert.equal(partitions.skipped[0]?.id, `${scenario.name}-skipped`);
  assert.equal(partitions.commitments[0]?.id, `${scenario.name}-commitment`);
  assert.ok(tasks.some((item) => item.id === `${scenario.name}-locked-pending`));
  assert.equal(countsById.has(`${scenario.name}-locked-pending`), false);
  assert.equal(countsById.has(`${scenario.name}-locked-done`), false);
  assert.equal(partitionedTasks.length, eligibleTasks.length);
  assert.deepEqual(
    [...eligibleTasks.map(({ id }) => id)].sort(),
    [...partitionedIds].sort()
  );
  assert.ok(partitionedIds.every((id) => countsById.get(id) === 1));
  console.log(`PASS planner partition at ${scenario.name}`);
}

console.log('PASS planner partitions are disjoint and include every eligible task');
