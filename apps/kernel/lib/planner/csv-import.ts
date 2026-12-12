import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  plannerCommitmentExceptions,
  plannerCommitments,
  plannerImportBatches,
} from '@/db/schema';
import type { PlannerCommitmentRow, PlannerBlock } from '@/lib/planner/types';
import {
  analyzePlannerCsv,
  buildPlannerCsvPreview,
  MAX_PLANNER_CSV_BYTES,
  normalizePlannerTitle,
  parsePlannerCsv,
  type ParsedPlannerCsv,
  type PlannerCsvPreview,
  type PlannerCsvRow,
} from '@/lib/planner/csv';
import { buildFixedBlocks } from '@/lib/planner/blocks';
import { addCalendarDays, weekdayForDate } from '@/lib/planner/time';
import { getPrayerTimesWithSource } from '@/lib/planner/prayer';
import { getPlannerSettings, listCommitments } from '@/lib/planner/repo';
import { todayPKT } from '@/lib/time';


const INSERT_CHUNK_SIZE = 100;
const IMPORT_BATCH_TTL_MS = 24 * 60 * 60 * 1000;

async function purgeExpiredPlannerImportBatches(userId: string) {
  const expiredBefore = new Date(Date.now() - IMPORT_BATCH_TTL_MS);

  await db.delete(plannerImportBatches).where(and(
    eq(plannerImportBatches.userId, userId),
    eq(plannerImportBatches.status, 'pending'),
    lt(plannerImportBatches.createdAt, expiredBefore),
    or(
      isNull(plannerImportBatches.confirmStartedAt),
      lt(plannerImportBatches.confirmStartedAt, expiredBefore)
    )!
  ));
}

export interface PlannerCsvPreviewResult {
  batchId: string | null;
  filename: string;
  preview: PlannerCsvPreview;
  duplicate: { filename: string; createdAt: Date; rowCount: number } | null;
}

function chunks<T>(values: T[], size = INSERT_CHUNK_SIZE): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function getPrayerBlocksByDate(userId: string): Promise<Map<string, PlannerBlock[]>> {
  const start = todayPKT();
  const dates = Array.from({ length: 7 }, (_, index) => addCalendarDays(start, index));
  const settings = await getPlannerSettings(userId);
  const prayerBlocksByDate = new Map<string, PlannerBlock[]>();
  const prayerResults = await Promise.all(
    dates.map((date) => getPrayerTimesWithSource(userId, date))
  );
  dates.forEach((date, index) => {
    prayerBlocksByDate.set(
      date,
      buildFixedBlocks({
        date,
        settings,
        prayers: prayerResults[index],
        commitments: [],
      }).filter((block) => block.kind === 'prayer')
    );
  });
  return prayerBlocksByDate;
}

async function findDuplicateHash(userId: string, contentHash: string) {
  const [batch] = await db.select({
    filename: plannerImportBatches.filename,
    createdAt: plannerImportBatches.createdAt,
    rowCount: plannerImportBatches.rowCount,
    contentHash: plannerImportBatches.contentHash,
  }).from(plannerImportBatches).where(and(
    eq(plannerImportBatches.userId, userId),
    eq(plannerImportBatches.contentHash, contentHash),
    eq(plannerImportBatches.status, 'done')
  )).orderBy(desc(plannerImportBatches.createdAt)).limit(1);
  return batch ?? null;
}

export async function preparePlannerCsvPreview(
  userId: string,
  parsed: ParsedPlannerCsv
): Promise<PlannerCsvPreviewResult> {
  await purgeExpiredPlannerImportBatches(userId);

  const [commitments, prayerBlocksByDate, duplicate] = await Promise.all([
    listCommitments(userId),
    getPrayerBlocksByDate(userId),
    findDuplicateHash(userId, parsed.contentHash),
  ]);
  const builtPreview = buildPlannerCsvPreview(
    parsed,
    commitments,
    prayerBlocksByDate,
    duplicate ? [duplicate] : []
  );
  const preview = builtPreview.preview;
  if (builtPreview.duplicate) {
    return {
      batchId: null,
      filename: parsed.filename,
      preview,
      duplicate: builtPreview.duplicate,
    };
  }

  const batchId = randomUUID();
  await db.insert(plannerImportBatches).values({
    id: batchId,
    userId,
    filename: parsed.filename,
    contentHash: parsed.contentHash,
    status: 'pending',
    rowCount: preview.counts.rows,
    createdCount: preview.counts.created,
    skippedCount: preview.counts.skipped,
    errorCount: preview.counts.errors,
  });
  return { batchId, filename: parsed.filename, preview, duplicate: builtPreview.duplicate };
}

function plannerRowValues(userId: string, batchId: string, row: PlannerCsvRow) {
  return {
    id: randomUUID(),
    userId,
    importBatchId: batchId,
    title: row.title,
    kind: row.kind,
    weekday: row.weekday,
    date: row.date,
    startTime: row.startTime!,
    endTime: row.endTime!,
    bufferBeforeMinutes: row.travelBeforeMinutes,
    bufferAfterMinutes: row.travelAfterMinutes,
    validFrom: row.validFrom,
    validTo: row.validTo,
    location: row.location,
    notes: row.notes,
    active: true,
  };
}

function insertCommitmentChunk(
  userId: string,
  batchId: string,
  rows: PlannerCsvRow[]
) {
  const values = sql.join(rows.map((row) => {
    const value = plannerRowValues(userId, batchId, row);
    return sql`(
      ${value.id}::uuid,
      ${value.userId}::text,
      ${value.importBatchId}::uuid,
      ${value.title}::text,
      ${normalizePlannerTitle(value.title)}::text,
      ${value.kind}::text,
      ${value.weekday}::smallint,
      ${value.date}::text,
      ${value.startTime}::text,
      ${value.endTime}::text,
      ${value.bufferBeforeMinutes}::smallint,
      ${value.bufferAfterMinutes}::smallint,
      ${value.validFrom}::text,
      ${value.validTo}::text,
      ${value.location}::text,
      ${value.notes}::text
    )`;
  }), sql`,`);
  return db.execute(sql`
    WITH incoming(
      id, user_id, import_batch_id, title, normalized_title, kind, weekday, date,
      start_time, end_time, buffer_before_minutes, buffer_after_minutes,
      valid_from, valid_to, location, notes
    ) AS (VALUES ${values})
    INSERT INTO planner_commitments (
      id, user_id, import_batch_id, title, kind, weekday, date, start_time, end_time,
      buffer_before_minutes, buffer_after_minutes, valid_from, valid_to, location, notes, active
    )
    SELECT
      incoming.id, incoming.user_id, incoming.import_batch_id, incoming.title,
      incoming.kind, incoming.weekday, incoming.date, incoming.start_time, incoming.end_time,
      incoming.buffer_before_minutes, incoming.buffer_after_minutes,
      incoming.valid_from, incoming.valid_to, incoming.location, incoming.notes, true
    FROM incoming
    WHERE EXISTS (
      SELECT 1 FROM planner_import_batches batch
      WHERE batch.user_id = incoming.user_id
        AND batch.id = incoming.import_batch_id
        AND batch.status = 'pending'
    )
    AND NOT EXISTS (
      SELECT 1 FROM planner_commitments existing
      WHERE existing.user_id = incoming.user_id
        AND existing.active = true
        AND lower(regexp_replace(btrim(existing.title), '[[:space:]]+', ' ', 'g')) =
          incoming.normalized_title
        AND existing.weekday IS NOT DISTINCT FROM incoming.weekday
        AND existing.date IS NOT DISTINCT FROM incoming.date
        AND existing.start_time = incoming.start_time
        AND existing.end_time = incoming.end_time
    )
    ON CONFLICT DO NOTHING
  `);
}

function insertHolidayExceptionsChunk(userId: string, batchId: string, rows: PlannerCsvRow[]) {
  const values = sql.join(rows.map((row) =>
    sql`(${row.date!}::text, ${weekdayForDate(row.date!)}::smallint)`
  ), sql`,`);
  return db.execute(sql`
    WITH holidays(date, weekday) AS (VALUES ${values})
    INSERT INTO planner_commitment_exceptions (user_id, commitment_id, date, import_batch_id)
    SELECT commitment.user_id, commitment.id, holiday.date, ${batchId}::uuid
    FROM holidays holiday
    JOIN planner_commitments commitment
      ON commitment.user_id = ${userId}
     AND commitment.active = true
     AND commitment.kind = 'lecture'
     AND (
       commitment.date = holiday.date
       OR (commitment.date IS NULL AND commitment.weekday = holiday.weekday)
     )
     AND (commitment.valid_from IS NULL OR commitment.valid_from <= holiday.date)
     AND (commitment.valid_to IS NULL OR commitment.valid_to >= holiday.date)
    WHERE EXISTS (
      SELECT 1 FROM planner_import_batches batch
      WHERE batch.user_id = ${userId}
        AND batch.id = ${batchId}::uuid
        AND batch.status = 'pending'
    )
    ON CONFLICT (user_id, commitment_id, date) DO NOTHING
  `);
}

export async function getPlannerImportBatch(userId: string, batchId: string) {
  const [batch] = await db.select().from(plannerImportBatches).where(and(
    eq(plannerImportBatches.userId, userId),
    eq(plannerImportBatches.id, batchId)
  )).limit(1);
  return batch ?? null;
}

async function claimPlannerImportBatch(userId: string, batchId: string) {
  const [claimed] = await db.update(plannerImportBatches)
    .set({ confirmStartedAt: new Date() })
    .where(and(
      eq(plannerImportBatches.userId, userId),
      eq(plannerImportBatches.id, batchId),
      eq(plannerImportBatches.status, 'pending'),
      isNull(plannerImportBatches.confirmStartedAt)
    ))
    .returning({ id: plannerImportBatches.id });

  return Boolean(claimed);
}

export async function confirmPlannerCsvImport(
  userId: string,
  batchId: string,
  bytes: Uint8Array,
  filename: string
): Promise<
  | { kind: 'conflict'; status: string }
  | { kind: 'success'; counts: { created: number; skipped: number; errors: number } }
> {
  await purgeExpiredPlannerImportBatches(userId);

  if (bytes.byteLength > MAX_PLANNER_CSV_BYTES) throw new Error('CSV file exceeds the 1 MB limit.');
  const parsed = parsePlannerCsv(bytes, filename);
  const batch = await getPlannerImportBatch(userId, batchId);
  if (!batch) throw new Error('Import preview batch was not found.');
  if (parsed.contentHash !== batch.contentHash) {
    throw new Error('Uploaded file does not match the previewed file.');
  }
  if (batch.status !== 'pending') return { kind: 'conflict', status: batch.status };


  const commitments = await listCommitments(userId);
  const analysis = analyzePlannerCsv(parsed.rows, commitments);

  if (!(await claimPlannerImportBatch(userId, batchId))) {
    const current = await getPlannerImportBatch(userId, batchId);
    return { kind: 'conflict', status: current?.status ?? 'unknown' };
  }

  const rowsToCreate = analysis.rows.filter(
    (row) => row.type === 'commitment' && row.issues.length === 0 && row.duplicateReason === null
  );
  const holidayRows = analysis.rows.filter(
    (row) => row.type === 'holiday' && row.issues.length === 0 && row.duplicateReason === null
  );
  const advisoryLock = db.execute(sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))
  `);
  const transactionQueries = [
    advisoryLock,
    ...chunks(rowsToCreate).map((part) => insertCommitmentChunk(userId, batchId, part)),
    ...chunks(holidayRows).map((part) => insertHolidayExceptionsChunk(userId, batchId, part)),
    db.execute(sql`
      UPDATE planner_import_batches batch
      SET status = 'done',
          created_count = (
            SELECT count(*)::integer FROM planner_commitments commitment
            WHERE commitment.user_id = batch.user_id
              AND commitment.import_batch_id = batch.id
          ),
          skipped_count = ${analysis.counts.skipped} + GREATEST(
            0,
            ${rowsToCreate.length} - (
              SELECT count(*)::integer FROM planner_commitments commitment
              WHERE commitment.user_id = batch.user_id
                AND commitment.import_batch_id = batch.id
            )
          ),
          error_count = ${analysis.counts.errors},
          completed_at = now()
      WHERE batch.user_id = ${userId}
        AND batch.id = ${batchId}::uuid
        AND batch.status = 'pending'
    `),
  ];

  try {
    await db.batch(transactionQueries as [typeof transactionQueries[number], ...typeof transactionQueries[number][]]);
  } catch {
    try {
      await db.update(plannerImportBatches).set({
        status: 'failed',
        createdCount: 0,
        skippedCount: analysis.counts.skipped,
        errorCount: analysis.counts.errors + 1,
        completedAt: new Date(),
      }).where(and(
        eq(plannerImportBatches.userId, userId),
        eq(plannerImportBatches.id, batchId),
        eq(plannerImportBatches.status, 'pending')
      ));
    } catch {
      console.error(`Planner CSV import batch ${batchId} could not be marked failed.`);
    }
    console.error(`Planner CSV import batch ${batchId} failed while inserting rows.`);
    throw new Error('Import failed after starting. The failed batch can be deleted.');
  }

  const completed = await getPlannerImportBatch(userId, batchId);
  if (!completed) throw new Error('Import preview batch was not found.');
  if (completed.status !== 'done') return { kind: 'conflict', status: completed.status };
  return {
    kind: 'success',
    counts: {
      created: completed.createdCount,
      skipped: completed.skippedCount,
      errors: completed.errorCount,
    },
  };
}

export async function listPlannerImportBatches(userId: string) {
  return db.select({
    id: plannerImportBatches.id,
    filename: plannerImportBatches.filename,
    status: plannerImportBatches.status,
    rowCount: plannerImportBatches.rowCount,
    createdCount: plannerImportBatches.createdCount,
    skippedCount: plannerImportBatches.skippedCount,
    errorCount: plannerImportBatches.errorCount,
    createdAt: plannerImportBatches.createdAt,
    completedAt: plannerImportBatches.completedAt,
  }).from(plannerImportBatches)
    .where(and(
      eq(plannerImportBatches.userId, userId),
      inArray(plannerImportBatches.status, ['done', 'failed'])
    ))
    .orderBy(desc(plannerImportBatches.createdAt));
}

export async function getPlannerBatchDeleteCounts(userId: string, batchId: string) {
  const [commitments, exceptions] = await Promise.all([
    db.select({ id: plannerCommitments.id }).from(plannerCommitments).where(and(
      eq(plannerCommitments.userId, userId),
      eq(plannerCommitments.importBatchId, batchId)
    )),
    db.select({ commitmentId: plannerCommitmentExceptions.commitmentId }).from(plannerCommitmentExceptions).where(and(
      eq(plannerCommitmentExceptions.userId, userId),
      eq(plannerCommitmentExceptions.importBatchId, batchId)
    )),
  ]);
  return { commitments: commitments.length, exceptions: exceptions.length };
}

export async function deletePlannerImportBatch(
  userId: string,
  batchId: string
): Promise<{ commitments: number; exceptions: number } | null> {
  const results = await db.batch([
    db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`),
    db.execute(sql`
      WITH counts AS MATERIALIZED (
        SELECT
          (
            SELECT count(*)::integer
            FROM planner_commitments
            WHERE user_id = ${userId}
              AND import_batch_id = ${batchId}::uuid
          ) AS commitments,
          (
            SELECT count(*)::integer
            FROM planner_commitment_exceptions
            WHERE user_id = ${userId}
              AND import_batch_id = ${batchId}::uuid
          ) AS exceptions
      ),
      deleted AS (
        DELETE FROM planner_import_batches
        WHERE user_id = ${userId}
          AND id = ${batchId}::uuid
          AND (
            status <> 'pending'
            OR confirm_started_at IS NULL
            OR confirm_started_at < now() - interval '10 minutes'
          )
        RETURNING id
      )
      SELECT counts.commitments, counts.exceptions
      FROM counts
      WHERE EXISTS (SELECT 1 FROM deleted)
    `),
  ]);

  const [deleteRow] = results[1].rows;
  if (!deleteRow) return null;

  return {
    commitments: Number(deleteRow.commitments),
    exceptions: Number(deleteRow.exceptions),
  };
}
