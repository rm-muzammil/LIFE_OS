import { NextResponse } from 'next/server';
import { getApiUserId } from '@/lib/auth';
import { PLANNER_CSV_TEMPLATE } from '@/lib/planner/csv-template';

export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return new NextResponse(PLANNER_CSV_TEMPLATE, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="planner-commitments-template.csv"',
      'Cache-Control': 'no-store',
    },
  });
}
