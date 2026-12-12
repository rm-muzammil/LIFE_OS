import { NextRequest, NextResponse } from 'next/server';
import { getApiUserId } from '@/lib/auth';
import {
  deletePlannerImportBatch,
  getPlannerBatchDeleteCounts,
  getPlannerImportBatch,
} from '@/lib/planner/csv-import';

export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!UUID_PATTERN.test(params.id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });

  const batch = await getPlannerImportBatch(userId, params.id);
  if (!batch) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const counts = await getPlannerBatchDeleteCounts(userId, params.id);

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    !('confirm' in body) ||
    body.confirm !== true
  ) {
    return NextResponse.json({ confirmRequired: true, counts });
  }

  const deletedCounts = await deletePlannerImportBatch(userId, params.id);
  if (!deletedCounts) {
    const confirming =
      batch.status === 'pending' &&
      batch.confirmStartedAt !== null &&
      Date.now() - batch.confirmStartedAt.getTime() < 10 * 60 * 1000;

    if (confirming) {
      return NextResponse.json(
        { error: 'Import confirmation is in progress. Try deleting this batch later.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, counts: deletedCounts });
}
