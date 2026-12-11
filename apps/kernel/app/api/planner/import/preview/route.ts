import { NextRequest, NextResponse } from 'next/server';
import { getApiUserId } from '@/lib/auth';
import { MAX_PLANNER_CSV_BYTES, parsePlannerCsv } from '@/lib/planner/csv';
import { preparePlannerCsvPreview } from '@/lib/planner/csv-import';

export const dynamic = 'force-dynamic';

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
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'A CSV file is required' }, { status: 400 });
  }
  if (file.size > MAX_PLANNER_CSV_BYTES) {
    return NextResponse.json({ error: 'CSV file exceeds the 1 MB limit' }, { status: 413 });
  }

  let parsed;
  try {
    parsed = parsePlannerCsv(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'CSV could not be previewed',
    }, { status: 400 });
  }
  try {
    const result = await preparePlannerCsvPreview(userId, parsed);
    return NextResponse.json({
      batchId: result.batchId,
      filename: result.filename,
      preview: {
        counts: result.preview.counts,
        errors: result.preview.errors,
        duplicateWarnings: result.preview.duplicateWarnings,
        overlapWarnings: result.preview.overlapWarnings,
      },
      duplicate: result.duplicate,
    });
  } catch {
    console.error('Planner CSV preview preparation failed.');
    return NextResponse.json({ error: 'CSV preview could not be completed' }, { status: 500 });
  }
}
