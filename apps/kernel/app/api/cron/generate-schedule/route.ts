import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { provinces } from '@/db/schema';
import { createInternalUserToken } from '@/lib/auth';
import { getInternalBaseUrl } from '@/lib/internal-base-url';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Thin wrapper: Vercel cron hits this GET endpoint, which internally calls
// the same generation logic as the manual "Regenerate" button (POST
// /api/scheduler/generate), once per user. CRON_SECRET authenticates the
// cron endpoint; each internal request carries a short-lived signed user token.
//
// "All users" = every distinct userId with at least one province row, since
// a user isn't meaningfully onboarded until they've registered a province
// (there's no separate users table — next-auth runs JWT-only, no DB
// adapter). A brand-new user who has only signed in but hasn't added any
// provinces yet won't get a cron-generated schedule until they do; the
// manual "Regenerate" button on /schedule still works for them immediately
// via the session-based path.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const origin = getInternalBaseUrl(req);
  const userRows = await db.selectDistinct({ userId: provinces.userId }).from(provinces);

  const results = await Promise.allSettled(
    userRows.map(async ({ userId }) => {
      const res = await fetch(`${origin}/api/scheduler/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-User-Token': createInternalUserToken(userId),
          ...(process.env.SCHEDULER_API_SECRET
            ? { Authorization: `Bearer ${process.env.SCHEDULER_API_SECRET}` }
            : {}),
        },
        body: JSON.stringify({}),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      return { userId, forwardedStatus: res.status, ...data };
    })
  );

  const summary = results.map((r, i) =>
    r.status === 'fulfilled' ? r.value : { userId: userRows[i].userId, error: String(r.reason) }
  );

  let ok = 0;
  let failed = 0;
  for (const [index, result] of results.entries()) {
    const userId = userRows[index].userId;
    const maskedUserId = `${userId.slice(0, 4)}…${userId.slice(-4)}`;
    if (result.status === 'fulfilled' && result.value.forwardedStatus === 200) {
      ok += 1;
    } else {
      failed += 1;
      console.error('cron/generate-schedule forwarded request failed', {
        userId: maskedUserId,
        status: result.status === 'fulfilled' ? result.value.forwardedStatus : 'no response',
      });
    }
  }
  console.info('cron/generate-schedule summary', { users: userRows.length, ok, failed });

  return NextResponse.json(
    { ranAt: new Date().toISOString(), summary },
    { status: userRows.length > 0 && failed === userRows.length ? 500 : 200 }
  );
}
