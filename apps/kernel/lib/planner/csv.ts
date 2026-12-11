import { createHash } from 'node:crypto';
import type { PlannerCommitmentRow, PlannerBlock } from '@/lib/planner/types';
import {
  addCalendarDays,
  isPlannerDate,
  parseTimeToMinutes,
  weekdayForDate,
} from '@/lib/planner/time';

export const MAX_PLANNER_CSV_BYTES = 1024 * 1024;
export const MAX_PLANNER_CSV_ROWS = 2000;

const FIELD_LIMITS = {
  type: 16,
  title: 120,
  kind: 16,
  day: 16,
  date: 10,
  start_time: 5,
  end_time: 5,
  valid_from: 10,
  valid_to: 10,
  location: 200,
  notes: 2000,
  travel_before_minutes: 3,
  travel_after_minutes: 3,
} as const;

const HEADERS = new Set(Object.keys(FIELD_LIMITS));
const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

export interface PlannerCsvIssue {
  row: number;
  column: string;
  reason: string;
}

export interface PlannerCsvRow {
  rowNumber: number;
  type: 'commitment' | 'holiday' | null;
  title: string;
  kind: 'lecture' | 'work' | 'other';
  weekday: number | null;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  validFrom: string | null;
  validTo: string | null;
  location: string | null;
  notes: string | null;
  travelBeforeMinutes: number;
  travelAfterMinutes: number;
  issues: PlannerCsvIssue[];
  duplicateReason: string | null;
}

export interface PlannerCsvOverlapWarning {
  row: number;
  date: string;
  kind: 'prayer' | 'commitment';
  reason: string;
}

export interface PlannerCsvPreview {
  rows: PlannerCsvRow[];
  errors: PlannerCsvIssue[];
  duplicateWarnings: Array<{ row: number; reason: string }>;
  overlapWarnings: PlannerCsvOverlapWarning[];
  counts: {
    rows: number;
    commitments: number;
    holidays: number;
    created: number;
    skipped: number;
    errors: number;
  };
}

export interface ParsedPlannerCsv {
  filename: string;
  contentHash: string;
  rows: PlannerCsvRow[];
  errors: PlannerCsvIssue[];
}

interface CsvRecord {
  cells: string[];
  rowNumber: number;
}

class CsvFormatError extends Error {}

function stripControls(value: string): string {
  return value.replace(CONTROL_CHARACTERS, '').trim();
}

function parseRecords(source: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  let quoteClosed = false;
  let physicalLine = 1;
  let recordStartLine = 1;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          quoteClosed = true;
        }
      } else {
        cell += character;
        if (character === '\r' || character === '\n') {
          if (character === '\r' && source[index + 1] === '\n') {
            cell += '\n';
            index += 1;
          }
          physicalLine += 1;
        }
      }
      continue;
    }

    if (quoteClosed && character !== ',' && character !== '\r' && character !== '\n') {
      throw new CsvFormatError('Unexpected character after a quoted CSV field.');
    }
    if (character === '"' && cell.length === 0 && !quoteClosed) {
      quoted = true;
    } else if (character === ',') {
      record.push(cell);
      cell = '';
      quoteClosed = false;
    } else if (character === '\r' || character === '\n') {
      record.push(cell);
      records.push({ cells: record, rowNumber: recordStartLine });
      record = [];
      cell = '';
      quoteClosed = false;
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      physicalLine += 1;
      recordStartLine = physicalLine;
    } else {
      if (character === '"' || quoteClosed) throw new CsvFormatError('Malformed CSV quoting.');
      cell += character;
    }
  }

  if (quoted) throw new CsvFormatError('Unclosed quoted CSV field.');
  if (cell.length > 0 || record.length > 0 || quoteClosed) {
    record.push(cell);
    records.push({ cells: record, rowNumber: recordStartLine });
  }
  return records;
}

function issue(row: number, column: string, reason: string): PlannerCsvIssue {
  return { row, column, reason };
}

function recordIsEmpty(record: CsvRecord): boolean {
  return record.cells.every((cell) => stripControls(cell) === '');
}

function normalizeHeader(value: string): string {
  const header = stripControls(value).toLowerCase();
  if (header === 'class' || header === 'subject') return 'title';
  if (header === 'weekday') return 'day';
  return header;
}

function normalizeField(
  value: string | undefined,
  rowNumber: number,
  column: keyof typeof FIELD_LIMITS,
  issues: PlannerCsvIssue[]
): string {
  const clean = stripControls(value ?? '');
  if (clean.length > FIELD_LIMITS[column]) {
    issues.push(issue(rowNumber, column, 'value exceeds the field length limit'));
  }
  return clean.slice(0, FIELD_LIMITS[column]);
}

function parseWeekday(value: string): number | null {
  const lowered = value.toLowerCase();
  if (/^[0-6]$/.test(lowered)) return Number(lowered);
  return WEEKDAYS[lowered] ?? null;
}

function parseMinutes(
  value: string,
  row: number,
  column: 'travel_before_minutes' | 'travel_after_minutes',
  issues: PlannerCsvIssue[]
): number {
  if (!value) return 0;
  if (!/^\d+$/.test(value)) {
    issues.push(issue(row, column, 'must be a whole number from 0 to 180'));
    return 0;
  }
  const minutes = Number(value);
  if (!Number.isSafeInteger(minutes) || minutes > 180) {
    issues.push(issue(row, column, 'must be a whole number from 0 to 180'));
    return 0;
  }
  return minutes;
}

function validateDate(value: string, row: number, column: 'date' | 'valid_from' | 'valid_to', issues: PlannerCsvIssue[]): string | null {
  if (!value) return null;
  if (!isPlannerDate(value)) {
    issues.push(issue(row, column, 'must be a valid YYYY-MM-DD date'));
    return null;
  }
  return value;
}

export function sanitizePlannerImportFilename(filename: string): string {
  return (filename.split(/[\\/]/).pop() ?? '').replace(CONTROL_CHARACTERS, '').trim();
}

export function parsePlannerCsv(bytes: Uint8Array, filename: string): ParsedPlannerCsv {
  if (bytes.byteLength > MAX_PLANNER_CSV_BYTES) throw new Error('CSV file exceeds the 1 MB limit.');
  const cleanFilename = sanitizePlannerImportFilename(filename);
  if (!cleanFilename || cleanFilename.length > 255) {
    throw new Error('Filename must be between 1 and 255 characters.');
  }

  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    throw new Error('CSV file must be valid UTF-8.');
  }

  let records: CsvRecord[];
  try {
    records = parseRecords(source);
  } catch (error) {
    throw new Error(error instanceof CsvFormatError ? error.message : 'CSV file is malformed.');
  }
  while (records.length > 0 && recordIsEmpty(records[records.length - 1])) records.pop();
  if (records.length === 0) throw new Error('CSV file must include a header row.');

  const positions = new Map<string, number>();
  const headerIssues: PlannerCsvIssue[] = [];
  records[0].cells.forEach((value, index) => {
    const header = normalizeHeader(value);
    if (!HEADERS.has(header)) return;
    if (positions.has(header)) {
      headerIssues.push(issue(1, header, 'header appears more than once'));
      return;
    }
    positions.set(header, index);
  });
  if (!positions.has('title')) headerIssues.push(issue(1, 'title', 'required header is missing'));
  if (!positions.has('day') && !positions.has('date')) {
    headerIssues.push(issue(1, 'day/date', 'at least one day or date header is required'));
  }
  if (headerIssues.length > 0) {
    const first = headerIssues[0];
    throw new Error(`CSV header error in '${first.column}': ${first.reason}.`);
  }

  const dataRecords = records.slice(1).filter((record) => !recordIsEmpty(record));
  if (dataRecords.length > MAX_PLANNER_CSV_ROWS) {
    throw new Error('CSV file exceeds the 2,000 row limit.');
  }

  const rows = dataRecords.map((record): PlannerCsvRow => {
    const rowNumber = record.rowNumber;
    const issues: PlannerCsvIssue[] = [];
    if (record.cells.length > records[0].cells.length) {
      issues.push(issue(rowNumber, 'row', 'contains more fields than the header'));
    }
    const cell = (column: keyof typeof FIELD_LIMITS) =>
      normalizeField(record.cells[positions.get(column) ?? -1], rowNumber, column, issues);

    const rawType = cell('type').toLowerCase();
    const type = rawType ? rawType : 'commitment';
    const validType = type === 'commitment' || type === 'holiday';
    if (!validType) issues.push(issue(rowNumber, 'type', 'must be commitment or holiday'));

    const title = cell('title');
    if (!title) issues.push(issue(rowNumber, 'title', 'is required'));

    const rawKind = cell('kind').toLowerCase();
    const kind = rawKind || 'lecture';
    if (type === 'commitment' && !['lecture', 'work', 'other'].includes(kind)) {
      issues.push(issue(rowNumber, 'kind', 'must be lecture, work, or other'));
    }

    const rawDay = cell('day').toLowerCase();
    const rawDate = cell('date');
    const day = rawDay ? parseWeekday(rawDay) : null;
    const date = validateDate(rawDate, rowNumber, 'date', issues);
    if (Boolean(rawDay) === Boolean(rawDate)) {
      issues.push(issue(rowNumber, rawDay ? 'date' : 'day/date', 'provide exactly one of day or date'));
    } else if (rawDay && day === null) {
      issues.push(issue(rowNumber, 'day', 'must be a weekday name or a number from 0 to 6'));
    }
    if (type === 'holiday' && !rawDate) {
      issues.push(issue(rowNumber, 'date', 'holiday rows require a date'));
    }
    if (type === 'holiday' && rawDay) {
      issues.push(issue(rowNumber, 'day', 'holiday rows must use a date, not a weekday'));
    }

    const startTime = cell('start_time');
    const endTime = cell('end_time');
    let normalizedStart: string | null = startTime || null;
    let normalizedEnd: string | null = endTime || null;
    if (type === 'commitment') {
      if (!startTime) issues.push(issue(rowNumber, 'start_time', 'is required'));
      else if (!TIME_PATTERN.test(startTime)) issues.push(issue(rowNumber, 'start_time', 'must use HH:MM'));
      if (!endTime) issues.push(issue(rowNumber, 'end_time', 'is required'));
      else if (!TIME_PATTERN.test(endTime)) issues.push(issue(rowNumber, 'end_time', 'must use HH:MM'));
      if (TIME_PATTERN.test(startTime) && TIME_PATTERN.test(endTime) &&
          parseTimeToMinutes(endTime)! <= parseTimeToMinutes(startTime)!) {
        issues.push(issue(rowNumber, 'end_time', 'must be after start_time; split rows crossing midnight'));
      }
    } else {
      normalizedStart = null;
      normalizedEnd = null;
    }

    const rawValidFrom = cell('valid_from');
    const rawValidTo = cell('valid_to');
    const validFrom = validateDate(rawValidFrom, rowNumber, 'valid_from', issues);
    const validTo = validateDate(rawValidTo, rowNumber, 'valid_to', issues);
    if (rawDay === '' && (rawValidFrom || rawValidTo)) {
      issues.push(issue(rowNumber, rawValidFrom ? 'valid_from' : 'valid_to', 'is only allowed for weekday rows'));
    }
    if (validFrom && validTo && validFrom > validTo) {
      issues.push(issue(rowNumber, 'valid_to', 'must not be earlier than valid_from'));
    }

    const travelBeforeMinutes = parseMinutes(
      cell('travel_before_minutes'),
      rowNumber,
      'travel_before_minutes',
      issues
    );
    const travelAfterMinutes = parseMinutes(
      cell('travel_after_minutes'),
      rowNumber,
      'travel_after_minutes',
      issues
    );

    return {
      rowNumber,
      type: validType ? type : null,
      title,
      kind: ['lecture', 'work', 'other'].includes(kind)
        ? kind as PlannerCsvRow['kind']
        : 'lecture',
      weekday: rawDay && day !== null ? day : null,
      date,
      startTime: normalizedStart,
      endTime: normalizedEnd,
      validFrom,
      validTo,
      location: cell('location') || null,
      notes: cell('notes') || null,
      travelBeforeMinutes,
      travelAfterMinutes,
      issues,
      duplicateReason: null,
    };
  });
  return {
    filename: cleanFilename,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
    rows,
    errors: rows.flatMap((row) => row.issues),
  };
}

export function normalizePlannerTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

function identityKey(value: {
  title: string;
  weekday: number | null;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
}): string {
  return JSON.stringify([
    normalizePlannerTitle(value.title),
    value.weekday,
    value.date,
    value.startTime,
    value.endTime,
  ]);
}

function isValidRow(row: PlannerCsvRow): boolean {
  return row.type !== null && row.issues.length === 0;
}

function rowMatchesDate(row: PlannerCsvRow, date: string): boolean {
  if (row.date) return row.date === date;
  return row.weekday === weekdayForDate(date);
}

function prayerOccurrencesForRow(
  row: PlannerCsvRow,
  prayerBlocksByDate: ReadonlyMap<string, PlannerBlock[]>
): Array<{ date: string; blocks: PlannerBlock[] }> {
  const sampleDates = [...prayerBlocksByDate.keys()].sort();
  if (sampleDates.length === 0) return [];
  if (row.date) {
    const exact = prayerBlocksByDate.get(row.date);
    if (exact) return [{ date: row.date, blocks: exact }];
    const representativeDate = sampleDates.find((date) =>
      weekdayForDate(date) === weekdayForDate(row.date!)
    );
    return representativeDate
      ? [{ date: row.date, blocks: prayerBlocksByDate.get(representativeDate)! }]
      : [];
  }
  if (row.weekday === null) return [];

  const sampleDate = sampleDates.find((date) => weekdayForDate(date) === row.weekday);
  if (!sampleDate) return [];
  const firstPossibleDate = [sampleDates[0], row.validFrom].filter(Boolean).sort().at(-1)!;
  const occurrenceDate = firstWeekdayOnOrAfter(firstPossibleDate, row.weekday);
  if (row.validTo && occurrenceDate > row.validTo) return [];
  return [{
    date: occurrenceDate,
    blocks: prayerBlocksByDate.get(sampleDate)!,
  }];
}

interface OverlapCommitment {
  weekday: number | null;
  date: string | null;
  validFrom: string | null;
  validTo: string | null;
  startTime: string;
  endTime: string;
  beforeMinutes: number;
  afterMinutes: number;
}

function rowForOverlap(row: PlannerCsvRow): OverlapCommitment {
  return {
    weekday: row.weekday,
    date: row.date,
    validFrom: row.validFrom,
    validTo: row.validTo,
    startTime: row.startTime!,
    endTime: row.endTime!,
    beforeMinutes: row.travelBeforeMinutes,
    afterMinutes: row.travelAfterMinutes,
  };
}

function commitmentForOverlap(commitment: PlannerCommitmentRow): OverlapCommitment {
  return {
    weekday: commitment.weekday,
    date: commitment.date,
    validFrom: commitment.validFrom,
    validTo: commitment.validTo,
    startTime: commitment.startTime,
    endTime: commitment.endTime,
    beforeMinutes: commitment.bufferBeforeMinutes,
    afterMinutes: commitment.bufferAfterMinutes,
  };
}

function firstWeekdayOnOrAfter(date: string, weekday: number): string {
  return addCalendarDays(date, (weekday - weekdayForDate(date) + 7) % 7);
}

function overlapDateBetweenCommitments(
  first: OverlapCommitment,
  second: OverlapCommitment
): string | null {
  if (!first.startTime || !first.endTime || !second.startTime || !second.endTime) return null;
  const firstStart = parseTimeToMinutes(first.startTime)! - first.beforeMinutes;
  const firstEnd = parseTimeToMinutes(first.endTime)! + first.afterMinutes;
  const secondStart = parseTimeToMinutes(second.startTime)! - second.beforeMinutes;
  const secondEnd = parseTimeToMinutes(second.endTime)! + second.afterMinutes;
  if (!(firstStart < secondEnd && secondStart < firstEnd)) return null;

  const isValidOn = (date: string, commitment: OverlapCommitment) =>
    (!commitment.validFrom || date >= commitment.validFrom) &&
    (!commitment.validTo || date <= commitment.validTo) &&
    (commitment.date ? commitment.date === date : commitment.weekday === weekdayForDate(date));

  if (first.date && second.date) {
    return first.date === second.date && isValidOn(first.date, first) && isValidOn(first.date, second)
      ? first.date
      : null;
  }
  if (first.date) {
    return isValidOn(first.date, first) && isValidOn(first.date, second) ? first.date : null;
  }
  if (second.date) {
    return isValidOn(second.date, first) && isValidOn(second.date, second) ? second.date : null;
  }
  if (first.weekday === null || first.weekday !== second.weekday) return null;
  const start = [first.validFrom, second.validFrom].filter(Boolean).sort().at(-1) ?? '0001-01-01';
  const end = [first.validTo, second.validTo].filter(Boolean).sort()[0] ?? '9999-12-31';
  if (start > end) return null;
  const occurrence = firstWeekdayOnOrAfter(start, first.weekday);
  return occurrence <= end ? occurrence : null;
}

export function analyzePlannerCsv(
  parsedRows: PlannerCsvRow[],
  activeCommitments: PlannerCommitmentRow[],
  prayerBlocksByDate: ReadonlyMap<string, PlannerBlock[]> = new Map()
): PlannerCsvPreview {
  const rows = parsedRows.map((row) => ({ ...row, issues: [...row.issues] }));
  const identities = new Set(
    activeCommitments.filter((commitment) => commitment.active).map(identityKey)
  );
  const holidayDates = new Set<string>();

  for (const row of rows) {
    if (!isValidRow(row)) continue;
    if (row.type === 'commitment') {
      const key = identityKey(row);
      if (identities.has(key)) {
        row.duplicateReason = 'already exists';
      } else {
        identities.add(key);
      }
    } else if (row.type === 'holiday' && row.date) {
      if (holidayDates.has(row.date)) row.duplicateReason = 'holiday date already included';
      else holidayDates.add(row.date);
    }
  }

  const importableCommitments = rows.filter(
    (row) => isValidRow(row) && row.type === 'commitment' && row.duplicateReason === null
  );
  const existingCommitments = activeCommitments
    .filter((commitment) => commitment.active)
    .map(commitmentForOverlap);
  const otherCommitments = [
    ...existingCommitments,
    ...importableCommitments.map(rowForOverlap),
  ];
  const overlapWarnings: PlannerCsvOverlapWarning[] = [];
  const warningKeys = new Set<string>();
  const warn = (row: PlannerCsvRow, date: string, kind: 'prayer' | 'commitment') => {
    const key = `${row.rowNumber}:${date}:${kind}`;
    if (warningKeys.has(key)) return;
    warningKeys.add(key);
    overlapWarnings.push({
      row: row.rowNumber,
      date,
      kind,
      reason: kind === 'prayer' ? 'overlaps a prayer block' : 'overlaps another commitment',
    });
  };

  for (let index = 0; index < importableCommitments.length; index += 1) {
    const row = importableCommitments[index];
    for (const [otherIndex, other] of otherCommitments.entries()) {
      if (otherIndex === existingCommitments.length + index) continue;
      const date = overlapDateBetweenCommitments(rowForOverlap(row), other);
      if (date) warn(row, date, 'commitment');
    }
    for (const { date, blocks } of prayerOccurrencesForRow(row, prayerBlocksByDate)) {
      if (row.date && !rowMatchesDate(row, date)) continue;
      if (row.validFrom && date < row.validFrom) continue;
      if (row.validTo && date > row.validTo) continue;
      const start = parseTimeToMinutes(row.startTime!)! - row.travelBeforeMinutes;
      const end = parseTimeToMinutes(row.endTime!)! + row.travelAfterMinutes;
      if (blocks.some((block) => start < block.endMinute && block.startMinute < end)) {
        warn(row, date, 'prayer');
      }
    }
  }

  const errors = rows.flatMap((row) => row.issues);
  const duplicateWarnings = rows
    .filter((row) => row.duplicateReason !== null)
    .map((row) => ({ row: row.rowNumber, reason: row.duplicateReason! }));
  const validCommitments = rows.filter((row) => isValidRow(row) && row.type === 'commitment');
  const validHolidays = rows.filter((row) => isValidRow(row) && row.type === 'holiday');
  const skipped = rows.filter((row) => row.issues.length > 0 || row.duplicateReason !== null).length;
  return {
    rows,
    errors,
    duplicateWarnings,
    overlapWarnings,
    counts: {
      rows: rows.length,
      commitments: validCommitments.length,
      holidays: validHolidays.length,
      created: importableCommitments.length,
      skipped,
      errors: errors.length,
    },
  };
}

export function getHolidayTargets(
  date: string,
  commitments: Array<Pick<PlannerCommitmentRow, 'id' | 'kind' | 'weekday' | 'date' | 'validFrom' | 'validTo' | 'active'>>,
): string[] {
  const weekday = weekdayForDate(date);
  return commitments
    .filter((commitment) =>
      commitment.active &&
      commitment.kind === 'lecture' &&
      (!commitment.validFrom || date >= commitment.validFrom) &&
      (!commitment.validTo || date <= commitment.validTo) &&
      (commitment.date ? commitment.date === date : commitment.weekday === weekday)
    )
    .map((commitment) => commitment.id);
}

export function buildPlannerCsvPreview(
  parsed: ParsedPlannerCsv,
  activeCommitments: PlannerCommitmentRow[],
  prayerBlocksByDate: ReadonlyMap<string, PlannerBlock[]>,
  previousImports: Array<{ filename: string; createdAt: Date; rowCount: number; contentHash: string }>
): {
  preview: PlannerCsvPreview;
  duplicate: { filename: string; createdAt: Date; rowCount: number } | null;
} {
  const matchingImport = previousImports.find((batch) => batch.contentHash === parsed.contentHash);
  const duplicate = matchingImport
    ? {
        filename: matchingImport.filename,
        createdAt: matchingImport.createdAt,
        rowCount: matchingImport.rowCount,
      }
    : null;
  return {
    preview: analyzePlannerCsv(parsed.rows, activeCommitments, prayerBlocksByDate),
    duplicate,
  };
}
