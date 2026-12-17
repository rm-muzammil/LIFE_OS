import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { faithDailyLogs } from '@/db/schema';
import { getApiUserId } from '@/lib/auth';
import { calculatePrayerStreak, type PrayerLog } from '@/lib/streak/prayer-streak';
import { addCalendarDays } from '@/lib/planner/time';
import { todayPKT } from '@/lib/time';

export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const date = todayPKT();
  const yesterday = addCalendarDays(date, -1);
  const earliestDate = addCalendarDays(yesterday, -800);

  try {
    const logs: PrayerLog[] = await db
      .select({
        date: faithDailyLogs.date,
        fajr: faithDailyLogs.fajr,
        dhuhr: faithDailyLogs.dhuhr,
        asr: faithDailyLogs.asr,
        maghrib: faithDailyLogs.maghrib,
        isha: faithDailyLogs.isha,
      })
      .from(faithDailyLogs)
      .where(and(
        eq(faithDailyLogs.userId, userId),
        gte(faithDailyLogs.date, earliestDate),
        lte(faithDailyLogs.date, date)
      ))
      .orderBy(asc(faithDailyLogs.date));

    const streak = calculatePrayerStreak(logs, date);
    return NextResponse.json({
      date,
      current: streak.current,
      longest: streak.longest,
      todayQualified: streak.todayQualified,
      todayPrayersDone: streak.todayPrayersDone,
      rule: 'five_prayers',
      freeze: {
        balance: streak.freezeBalance,
        max: 2,
        earnedEvery: 7,
        usedToday: streak.usedToday,
      },
      week: streak.week,
      updatedAt: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'no-store, must-revalidate' } });
  } catch (error) {
    console.error('streak GET error', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
