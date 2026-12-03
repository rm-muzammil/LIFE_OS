import { desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { faithDailyLogs, faithSettings } from '@/db/schema';
import { getApiUserId } from '@/lib/auth';
import { generateDailyGuidance } from '@/lib/faith/guidance';
import { getHijriDate } from '@/lib/faith/hijri';
import { getUserGeminiKeys } from '@/lib/gemini';
import { refreshFaithProvinceScore } from '@/lib/faith/refresh';
import { todayPKT } from '@/lib/time';
import { isRecord } from '@/lib/faith/validation';
import type { DailyGuidance } from '@/lib/faith/types';

export const dynamic = 'force-dynamic';

function isDailyGuidance(value: unknown): value is DailyGuidance {
  if (!isRecord(value) || !isRecord(value.verse) || !isRecord(value.hadith)) return false;
  return (
    typeof value.greeting === 'string' &&
    typeof value.focusToday === 'string' &&
    (value.weaknessAlert === null || typeof value.weaknessAlert === 'string') &&
    typeof value.verse.arabic === 'string' &&
    typeof value.verse.translation === 'string' &&
    typeof value.verse.reference === 'string' &&
    typeof value.hadith.text === 'string' &&
    typeof value.hadith.source === 'string' &&
    (value.specialDay === null || typeof value.specialDay === 'string') &&
    Array.isArray(value.actionItems) &&
    value.actionItems.every((item) => typeof item === 'string') &&
    typeof value.generatedAt === 'string'
  );
}

function parseCachedGuidance(value: string | undefined): DailyGuidance | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isDailyGuidance(parsed) ? parsed : null;
  } catch {
    console.warn('Faith guidance cache is invalid; regenerating it.');
    return null;
  }
}

export async function GET() {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settingsRows = await db
    .select({ key: faithSettings.key, value: faithSettings.value })
    .from(faithSettings)
    .where(eq(faithSettings.userId, userId));
  const settings = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]));
  const today = todayPKT();
  const cachedGuidance = parseCachedGuidance(settings.daily_guidance);
  if (settings.daily_guidance_date === today && cachedGuidance) {
    return NextResponse.json(cachedGuidance);
  }
  const fallback = settings.daily_guidance_date !== today ? cachedGuidance : null;
  const apiKeys = await getUserGeminiKeys(userId);
  if (apiKeys.length === 0) {
    return NextResponse.json(
      { error: 'no_api_key', ...(fallback ? { fallback } : {}) },
      { status: 503 }
    );
  }

  const recentLogs = await db
    .select()
    .from(faithDailyLogs)
    .where(eq(faithDailyLogs.userId, userId))
    .orderBy(desc(faithDailyLogs.date))
    .limit(7);
  const hijri = await getHijriDate(new Date(), settings);
  const guidance = await generateDailyGuidance(recentLogs, hijri, apiKeys);
  if (!guidance) {
    console.error('Faith guidance generation failed.');
    return NextResponse.json(
      { error: 'generation_failed', ...(fallback ? { fallback } : {}) },
      { status: 503 }
    );
  }

  const now = new Date();
  await db
    .insert(faithSettings)
    .values({
      userId,
      key: 'daily_guidance',
      value: JSON.stringify(guidance),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [faithSettings.userId, faithSettings.key],
      set: { value: JSON.stringify(guidance), updatedAt: now },
    });
  await db
    .insert(faithSettings)
    .values({ userId, key: 'daily_guidance_date', value: today, updatedAt: now })
    .onConflictDoUpdate({
      target: [faithSettings.userId, faithSettings.key],
      set: { value: today, updatedAt: now },
    });
  return NextResponse.json(guidance);
}

export async function DELETE() {
  const userId = await getApiUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const now = new Date();
  await db
    .insert(faithSettings)
    .values({ userId, key: 'daily_guidance_date', value: '', updatedAt: now })
    .onConflictDoUpdate({
      target: [faithSettings.userId, faithSettings.key],
      set: { value: '', updatedAt: now },
    });
  await refreshFaithProvinceScore(userId);
  return NextResponse.json({ ok: true });
}
