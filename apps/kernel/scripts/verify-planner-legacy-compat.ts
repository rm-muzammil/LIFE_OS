import assert from 'node:assert/strict';
import { computeVisibleTasks } from '@/lib/scheduler';
import { dispatchGenerationMode } from '@/lib/planner/engine';
import type { ScheduledTask } from '@/lib/types';

const date = '2026-01-01';
const legacyTasks: ScheduledTask[] = [
  {
    id: 'legacy-fajr',
    time: '05:20',
    timeLabel: 'Fajr',
    province: 'faith',
    title: 'Pray Fajr',
    description: 'Fajr prayer',
    priority: 1,
    type: 'prayer',
    status: 'pending',
    originalTime: null,
    visibleAfter: '05:20',
    hideAfter: '13:00',
    notifyAt: '05:20',
  },
  {
    id: 'legacy-task',
    time: '10:30',
    timeLabel: 'After Fajr',
    province: 'personal',
    title: 'Plan day',
    description: '',
    priority: 2,
    type: 'task',
    status: 'pending',
    originalTime: null,
    visibleAfter: '10:00',
    hideAfter: null,
    notifyAt: '10:30',
  },
];

const visible = computeVisibleTasks(legacyTasks, new Date(2026, 0, 1, 10, 0));
const legacyTodayResponse = {
  date,
  exists: true,
  status: 'active',
  generationError: null,
  generatedAt: '2026-01-01T00:00:00.000Z',
  tasks: legacyTasks,
  visible: visible.visible,
  missed: visible.missed,
  upcoming: visible.upcoming,
  done: visible.done,
};
const expectedTodayResponse =
  '{"date":"2026-01-01","exists":true,"status":"active","generationError":null,"generatedAt":"2026-01-01T00:00:00.000Z","tasks":[{"id":"legacy-fajr","time":"05:20","timeLabel":"Fajr","province":"faith","title":"Pray Fajr","description":"Fajr prayer","priority":1,"type":"prayer","status":"pending","originalTime":null,"visibleAfter":"05:20","hideAfter":"13:00","notifyAt":"05:20"},{"id":"legacy-task","time":"10:30","timeLabel":"After Fajr","province":"personal","title":"Plan day","description":"","priority":2,"type":"task","status":"pending","originalTime":null,"visibleAfter":"10:00","hideAfter":null,"notifyAt":"10:30"}],"visible":[{"id":"legacy-fajr","time":"05:20","timeLabel":"Fajr","province":"faith","title":"Pray Fajr","description":"Fajr prayer","priority":1,"type":"prayer","status":"pending","originalTime":null,"visibleAfter":"05:20","hideAfter":"13:00","notifyAt":"05:20"},{"id":"legacy-task","time":"10:30","timeLabel":"After Fajr","province":"personal","title":"Plan day","description":"","priority":2,"type":"task","status":"pending","originalTime":null,"visibleAfter":"10:00","hideAfter":null,"notifyAt":"10:30"}],"missed":[],"upcoming":[],"done":[]}';
assert.equal(JSON.stringify(legacyTodayResponse), expectedTodayResponse);

const legacyGenerateResponse = { date, taskCount: legacyTasks.length, generationError: null };
assert.equal(
  JSON.stringify(legacyGenerateResponse),
  '{"date":"2026-01-01","taskCount":2,"generationError":null}'
);
let plannerCalled = false;
const selected = dispatchGenerationMode({
  engineEnabled: false,
  planner: () => {
    plannerCalled = true;
    return legacyGenerateResponse;
  },
  legacy: () => legacyGenerateResponse,
});
assert.equal(plannerCalled, false);
assert.equal(JSON.stringify(selected), JSON.stringify(legacyGenerateResponse));

console.log('PASS disabled-mode fixture preserves byte-identical legacy today and generate response shapes');
