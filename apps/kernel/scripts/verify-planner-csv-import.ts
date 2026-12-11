import assert from 'node:assert/strict';
import {
  analyzePlannerCsv,
  buildPlannerCsvPreview,
  getHolidayTargets,
  parsePlannerCsv,
  type PlannerCsvRow,
} from '@/lib/planner/csv';
import type { PlannerCommitmentRow, PlannerBlock } from '@/lib/planner/types';

function commitment(
  id: string,
  values: Partial<PlannerCommitmentRow> = {}
): PlannerCommitmentRow {
  return {
    id,
    userId: 'fixture-user',
    importBatchId: null,
    title: id,
    kind: 'lecture',
    weekday: 1,
    date: null,
    startTime: '09:00',
    endTime: '10:00',
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    validFrom: null,
    validTo: null,
    location: null,
    notes: null,
    active: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...values,
  };
}

const headers = [
  'type',
  'class',
  'kind',
  'weekday',
  'date',
  'start_time',
  'end_time',
  'valid_from',
  'valid_to',
  'location',
  'notes',
  'travel_before_minutes',
  'travel_after_minutes',
] as const;
function csvRow(values: Partial<Record<(typeof headers)[number], string>>): string {
  return headers.map((header) => {
    const value = values[header] ?? '';
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(',');
}
const csv = [
  headers.join(','),
  csvRow({
    type: 'commitment', class: 'Algorithms', kind: 'lecture', weekday: 'Monday',
    start_time: '09:30', end_time: '10:30', valid_from: '2026-12-01',
    valid_to: '2027-01-31', location: 'Room A', notes: 'Weekly lecture',
    travel_before_minutes: '15', travel_after_minutes: '0',
  }),
  csvRow({
    type: 'commitment', class: ' algorithms ', kind: 'lecture', weekday: 'Monday',
    start_time: '09:30', end_time: '10:30', valid_from: '2026-12-01',
    valid_to: '2027-01-31', travel_before_minutes: '0', travel_after_minutes: '0',
  }),
  csvRow({
    type: 'commitment', class: 'BIOLOGY', kind: 'lecture', weekday: 'Tuesday',
    start_time: '11:00', end_time: '12:00', travel_before_minutes: '0', travel_after_minutes: '0',
  }),
  csvRow({
    type: 'commitment', class: 'Wedding', kind: 'other', date: '2026-12-19',
    start_time: '18:00', end_time: '22:00', travel_before_minutes: '0', travel_after_minutes: '0',
  }),
  csvRow({ type: 'holiday', class: 'Winter break', date: '2026-12-14' }),
  csvRow({ type: 'holiday', class: 'Winter holiday repeat', date: '2026-12-14' }),
  csvRow({
    type: 'commitment', class: 'Overnight', kind: 'other', weekday: 'Tuesday',
    start_time: '23:00', end_time: '01:00', travel_before_minutes: '0', travel_after_minutes: '0',
  }),
  csvRow({
    type: 'commitment', class: 'SECRET invalid row', kind: 'other',
    start_time: '10:00', end_time: '11:00', travel_before_minutes: '0', travel_after_minutes: '0',
  }),
].join('\n');
const bytes = new TextEncoder().encode(csv);
const parsed = parsePlannerCsv(bytes, 'planner.csv');
assert.equal(parsed.rows.length, 8);
assert.equal(parsed.rows[0].title, 'Algorithms');
assert.equal(parsed.rows[0].weekday, 1, 'weekday name alias maps to Monday');
assert.equal(parsed.rows[2].weekday, 2, 'Tuesday weekday name maps to 2');
assert.ok(parsed.rows[6].issues.some((item) =>
  item.column === 'end_time' && item.reason.includes('split rows crossing midnight')
));
assert.ok(parsed.rows[7].issues.some((item) => item.column === 'day/date'));
assert.ok(parsed.errors.every((item) => !JSON.stringify(item).includes('SECRET')));
assert.ok(parsed.rows[4].type === 'holiday' && parsed.rows[4].date === '2026-12-14');
console.log('PASS CSV aliases, weekday names, validation errors, and midnight split requirement');

const existing = [
  commitment('existing-monday-lecture', {
    title: 'Existing Class',
    weekday: 1,
    startTime: '09:00',
    endTime: '10:00',
    validFrom: '2026-12-01',
    validTo: '2027-01-31',
  }),
  commitment('existing-biology', {
    title: 'Biology',
    weekday: 2,
    startTime: '11:00',
    endTime: '12:00',
  }),
  commitment('inactive-biology', {
    title: 'Biology',
    weekday: 2,
    startTime: '11:00',
    endTime: '12:00',
    active: false,
  }),
  commitment('one-off-lecture', {
    title: 'One-off lecture',
    weekday: null,
    date: '2026-12-14',
    startTime: '14:00',
    endTime: '15:00',
  }),
];
const prayerBlocks: PlannerBlock[] = [
  { id: 'prayer-block', title: 'Fajr', kind: 'prayer', startMinute: 540, endMinute: 570 },
];
const preview = analyzePlannerCsv(parsed.rows, existing, new Map([
  ['2026-12-14', prayerBlocks],
]));
assert.deepEqual(preview.duplicateWarnings, [
  { row: 3, reason: 'already exists' },
  { row: 4, reason: 'already exists' },
  { row: 7, reason: 'holiday date already included' },
]);
assert.ok(preview.overlapWarnings.some((item) => item.row === 2 && item.kind === 'prayer'));
assert.ok(preview.overlapWarnings.some((item) => item.row === 2 && item.kind === 'commitment'));
assert.equal(preview.counts.created, 2, 'duplicates and invalid rows are not importable');
console.log('PASS active-commitment duplicate detection, repeated holidays, and overlap warnings');

const holidayTargets = getHolidayTargets('2026-12-14', [
  { id: 'existing-weekly', kind: 'lecture', weekday: 1, date: null, validFrom: null, validTo: null, active: true },
  { id: 'same-file-weekly', kind: 'lecture', weekday: 1, date: null, validFrom: '2026-12-01', validTo: '2027-01-31', active: true },
  { id: 'same-date-lecture', kind: 'lecture', weekday: null, date: '2026-12-14', validFrom: null, validTo: null, active: true },
  { id: 'wrong-weekday', kind: 'lecture', weekday: 2, date: null, validFrom: null, validTo: null, active: true },
  { id: 'outside-validity', kind: 'lecture', weekday: 1, date: null, validFrom: '2027-01-01', validTo: null, active: true },
  { id: 'work-block', kind: 'work', weekday: 1, date: null, validFrom: null, validTo: null, active: true },
]);
assert.deepEqual(holidayTargets, ['existing-weekly', 'same-file-weekly', 'same-date-lecture']);
console.log('PASS holiday expansion includes existing and same-file lecture commitments only');

const reimportExisting = [
  ...existing,
  commitment('created-algorithms', {
    title: 'Algorithms',
    weekday: 1,
    startTime: '09:30',
    endTime: '10:30',
    validFrom: '2026-12-01',
    validTo: '2027-01-31',
    bufferBeforeMinutes: 15,
  }),
  commitment('created-wedding', {
    title: 'Wedding',
    kind: 'other',
    weekday: null,
    date: '2026-12-19',
    startTime: '18:00',
    endTime: '22:00',
  }),
];
const reimport = analyzePlannerCsv(parsed.rows, reimportExisting);
assert.equal(reimport.counts.created, 0, 're-imported commitments are skipped by identity');
assert.ok(reimport.duplicateWarnings.some((item) => item.reason === 'already exists'));
const duplicatePreview = buildPlannerCsvPreview(
  parsed,
  existing,
  new Map(),
  [{
    filename: 'planner.csv',
    createdAt: new Date(2026, 11, 10),
    rowCount: parsed.rows.length,
    contentHash: parsed.contentHash,
  }]
);
assert.equal(duplicatePreview.duplicate?.filename, 'planner.csv');
const distinctContent = parsePlannerCsv(
  new TextEncoder().encode(`${csv}\n`),
  'planner.csv'
);
assert.notEqual(distinctContent.contentHash, parsed.contentHash);
console.log('PASS repeated imports are idempotent and identical content produces a hash warning');

const aliasCsv = parsePlannerCsv(
  new TextEncoder().encode('subject,weekday,start_time,end_time\nHistory,Sun,09:00,10:00'),
  'aliases.csv'
);
assert.equal(aliasCsv.rows[0].title, 'History');
assert.equal(aliasCsv.rows[0].weekday, 0);
assert.equal(aliasCsv.rows[0].type, 'commitment', 'type defaults to commitment');
assert.equal(aliasCsv.rows[0].kind, 'lecture', 'kind defaults to lecture');

const invalidValidity = parsePlannerCsv(
  new TextEncoder().encode('title,date,start_time,end_time,valid_from\nEvent,2026-12-19,10:00,11:00,2026-12-01'),
  'validity.csv'
);
assert.ok(invalidValidity.errors.some((item) => item.column === 'valid_from'));

const overLimitRows = `title,day,start_time,end_time\n${'Test,Mon,09:00,10:00\n'.repeat(2001)}`;
assert.throws(
  () => parsePlannerCsv(new TextEncoder().encode(overLimitRows), 'too-many.csv'),
  /2,000 row limit/
);
assert.ok(
  parsePlannerCsv(new TextEncoder().encode('title,day,start_time,end_time\n"Safe\u0000 Title",Mon,09:00,10:00'), 'control.csv')
    .rows[0].title.includes('Safe Title')
);
console.log('PASS default aliases, valid_from restrictions, row limits, and control-character stripping');
