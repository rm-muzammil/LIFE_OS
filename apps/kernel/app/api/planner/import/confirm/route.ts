import { NextRequest, NextResponse } from 'next/server';
import { getApiUserId } from '@/lib/auth';
import { confirmPlannerCsvImport } from '@/lib/planner/csv-import';
import { MAX_PLANNER_CSV_BYTES, parsePlannerCsv } from '@/lib/planner/csv';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_PLANNER_CSV_BYTES + 16_384) {
    return NextResponse.json({ error: 'CSV upload exceeds the 1 MB limit' }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'A multipart CSV upload is required' }, { status: 400 });
  }
  const file = form.get('file');
  const batchId = form.get('batchId');
  if (!(file instanceof File)) return NextResponse.json({ error: 'A CSV file is required' }, { status: 400 });
  if (file.size > MAX_PLANNER_CSV_BYTES) {
    return NextResponse.json({ error: 'CSV file exceeds the 1 MB limit' }, { status: 413 });
  }
  if (typeof batchId !== 'string' || !UUID_PATTERN.test(batchId)) {
    return NextResponse.json({ error: 'A valid preview batchId is required' }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    parsePlannerCsv(bytes, file.name);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'CSV could not be confirmed',
    }, { status: 400 });
  }

  try {
    const result = await confirmPlannerCsvImport(
      userId,
      batchId,
      bytes,
      file.name
    );
    if (result.kind === 'conflict') {
      return NextResponse.json({
        error: 'This import batch has already been confirmed or is being processed',
        status: result.status,
      }, { status: 409 });
    }
    return NextResponse.json({ batchId, ...result.counts });
  } catch (error) {
    if (error instanceof Error && (
      error.message === 'Import preview batch was not found.' ||
      error.message === 'Uploaded file does not match the previewed file.'
    )) {
      return NextResponse.json({ error: error.message }, {
        status: error.message.includes('not found') ? 404 : 400,
      });
    }
    if (error instanceof Error && (
      error.message === 'CSV file exceeds the 1 MB limit.' ||
      error.message.startsWith('CSV file') ||
      error.message.startsWith('Filename must')
    )) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Planner CSV import confirmation failed.');
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Import failed. The batch can be deleted.',
    }, { status: 500 });
  }
}
