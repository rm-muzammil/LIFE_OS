import assert from 'node:assert/strict';
import { getDashboardTodayGroups } from '@/lib/dashboard-today';
import { getTaskProvincePresentation } from '@/lib/task-province-presentation';
import type { ScheduledTask } from '@/lib/types';

function task(
  id: string,
  status: ScheduledTask['status'],
  startTime: string,
  endTime: string,
  values: Partial<ScheduledTask> = {}
): ScheduledTask {
  return {
    id,
    title: id,
    time: startTime,
    timeLabel: id,
    province: 'faith',
    description: '',
    priority: 1,
    type: 'task',
    status,
    originalTime: null,
    visibleAfter: startTime,
    hideAfter: null,
    notifyAt: startTime,
    startTime,
    endTime,
    ...values,
  };
}

const groups = getDashboardTodayGroups([
  task('active-later-start', 'pending', '10:10', '10:45', {
    href: '/faith/dhikr/morning',
    description: 'Count each part in Faith > Dhikr',
  }),
  task('active-earlier-start', 'pending', '10:00', '10:30'),
  task('next-2', 'pending', '11:00', '11:15'),
  task('next-1', 'pending', '10:45', '11:00'),
  task('next-3', 'pending', '11:30', '11:45'),
  task('earlier', 'pending', '09:00', '09:30'),
  task('done', 'done', '08:00', '08:30'),
  task('skip', 'skipped', '09:30', '10:00'),
  task('commitment', 'pending', '10:00', '12:00', { kind: 'commitment' }),
], 10 * 60 + 15);

assert.deepEqual(
  groups.nowAndNext.map((item) => item.id),
  ['active-earlier-start', 'active-later-start', 'next-1', 'next-2']
);
assert.deepEqual(groups.earlier.map((item) => item.id), ['earlier']);
assert.deepEqual(groups.completed.map((item) => item.id), ['done']);
assert.equal(groups.nowAndNext.find((item) => item.id === 'active-later-start')?.href, '/faith/dhikr/morning');
assert.equal(getTaskProvincePresentation('sk').label, 'Learning');
console.log('PASS dashboard Today groups active items, next two, earlier pending, and completed by time');
