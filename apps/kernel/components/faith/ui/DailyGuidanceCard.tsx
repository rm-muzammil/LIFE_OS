'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Sparkles,
  Star,
} from 'lucide-react';
import { cn } from '@/lib/faith/ui-utils';
import { isRecord } from '@/lib/faith/validation';
import type { DailyGuidance } from '@/lib/faith/types';
import { amiri } from '@/lib/faith/fonts';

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

export function DailyGuidanceCard({ compact = false }: { compact?: boolean }) {
  const [guidance, setGuidance] = useState<DailyGuidance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'no-api-key' | 'unavailable' | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [refreshAllowedAt, setRefreshAllowedAt] = useState(0);
  const [refreshWait, setRefreshWait] = useState(0);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      if (force) {
        const clearResponse = await fetch('/api/faith/guidance', { method: 'DELETE' });
        if (!clearResponse.ok) throw new Error('Guidance cache could not be cleared.');
      }
      const response = await fetch('/api/faith/guidance', { cache: 'no-store' });
      const data: unknown = await response.json();
      if (isRecord(data) && typeof data.error === 'string') {
        if (isDailyGuidance(data.fallback)) setGuidance(data.fallback);
        setError(data.error === 'no_api_key' ? 'no-api-key' : 'unavailable');
        return;
      }
      if (!response.ok || !isDailyGuidance(data)) {
        setError('unavailable');
        return;
      }
      setGuidance(data);
    } catch {
      setError('unavailable');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!refreshAllowedAt) return;
    const interval = window.setInterval(() => {
      const secondsRemaining = Math.max(0, Math.ceil((refreshAllowedAt - Date.now()) / 1000));
      setRefreshWait(secondsRemaining);
      if (secondsRemaining === 0) setRefreshAllowedAt(0);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [refreshAllowedAt]);

  function refresh() {
    if (loading || Date.now() < refreshAllowedAt) return;
    setRefreshAllowedAt(Date.now() + 60_000);
    setRefreshWait(60);
    void load(true);
  }

  return (
    <section className="card border-brand-500/20 bg-gradient-to-br from-zinc-900 to-zinc-900/80 p-5">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-brand-400" strokeWidth={1.75} />
          <h2 className="text-xs font-semibold uppercase tracking-widest text-brand-400">
            Daily Guidance
          </h2>
          {guidance && <span className="font-mono text-[10px] text-zinc-600">AI · Gemini</span>}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={refresh}
            disabled={loading || refreshWait > 0}
            className="rounded-lg p-1.5 text-zinc-500 transition-all hover:bg-zinc-800 hover:text-zinc-300 disabled:opacity-40"
            title={refreshWait > 0 ? `Available in ${refreshWait}s` : 'Refresh guidance'}
            aria-label={refreshWait > 0 ? `Refresh in ${refreshWait} seconds` : 'Refresh guidance'}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
          {!compact && (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="rounded-lg p-1.5 text-zinc-500 transition-all hover:bg-zinc-800 hover:text-zinc-300"
              aria-label={expanded ? 'Collapse guidance' : 'Expand guidance'}
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      {loading && (
        <div role="status" className="space-y-3 animate-pulse">
          <div className="h-4 w-3/4 rounded bg-zinc-800" />
          <div className="h-3 w-full rounded bg-zinc-800" />
          <div className="h-3 w-5/6 rounded bg-zinc-800" />
        </div>
      )}

      {!loading && error === 'no-api-key' && (
        <p role="status" className="text-sm leading-relaxed text-zinc-400">
          Add a Gemini API key to enable daily guidance.{' '}
          <Link href="/settings" className="text-brand-400 underline underline-offset-2">
            Open Settings
          </Link>
        </p>
      )}
      {!loading && error === 'unavailable' && (
        <p role="status" className="text-sm leading-relaxed text-zinc-400">
          Guidance is unavailable right now. Please try again later.
        </p>
      )}

      {!loading && guidance && (compact || expanded) && (
        compact ? <CompactGuidance guidance={guidance} /> : <FullGuidance guidance={guidance} />
      )}
      {!loading && guidance && !compact && !expanded && (
        <p className="truncate text-xs text-zinc-500">{guidance.focusToday}</p>
      )}
    </section>
  );
}

function CompactGuidance({ guidance }: { guidance: DailyGuidance }) {
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium leading-relaxed text-zinc-300">{guidance.greeting}</p>
      {guidance.specialDay && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2">
          <Star className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" strokeWidth={1.75} />
          <p className="text-xs leading-relaxed text-amber-300">{guidance.specialDay}</p>
        </div>
      )}
      {guidance.weaknessAlert && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" strokeWidth={1.75} />
          <p className="text-xs leading-relaxed text-red-300">{guidance.weaknessAlert}</p>
        </div>
      )}
      <div className="rounded-xl bg-zinc-800/60 px-3 py-2.5">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Focus today</p>
        <p className="text-sm leading-relaxed text-zinc-300">{guidance.focusToday}</p>
      </div>
      <div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Today’s Actions</p>
        <ul className="space-y-1.5">
          {guidance.actionItems.map((item, index) => (
            <li key={`${index}-${item}`} className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" strokeWidth={2} />
              <span className="text-xs leading-relaxed text-zinc-400">{item}</span>
            </li>
          ))}
        </ul>
      </div>
      <details className="rounded-xl border border-brand-500/20 px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-zinc-400">
          <BookOpen className="mr-1.5 inline h-3.5 w-3.5" /> Verse
        </summary>
        <div className="mt-2 space-y-1.5 border-l-2 border-brand-500/40 pl-3">
          <p className={`${amiri.className} text-lg leading-[2] text-zinc-200`} dir="rtl">
            {guidance.verse.arabic}
          </p>
          <p className="text-xs italic leading-relaxed text-zinc-400">“{guidance.verse.translation}”</p>
          <p className="text-[10px] text-zinc-600">{guidance.verse.reference}</p>
        </div>
      </details>
      <details className="rounded-xl border border-zinc-800 px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-zinc-400">Hadith</summary>
        <div className="mt-2 space-y-1 border-l-2 border-zinc-600/40 pl-3">
          <p className="text-xs italic leading-relaxed text-zinc-400">“{guidance.hadith.text}”</p>
          <p className="text-[10px] text-zinc-600">{guidance.hadith.source}</p>
        </div>
      </details>
    </div>
  );
}

function FullGuidance({ guidance }: { guidance: DailyGuidance }) {
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium leading-relaxed text-zinc-300">{guidance.greeting}</p>

      {guidance.specialDay && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5">
          <Star className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" strokeWidth={1.75} />
          <p className="text-xs leading-relaxed text-amber-300">{guidance.specialDay}</p>
        </div>
      )}

      {guidance.weaknessAlert && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" strokeWidth={1.75} />
          <p className="text-xs leading-relaxed text-red-300">{guidance.weaknessAlert}</p>
        </div>
      )}

      <div className="rounded-xl bg-zinc-800/60 px-3 py-3">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Focus Today</p>
        <p className="text-sm leading-relaxed text-zinc-300">{guidance.focusToday}</p>
      </div>

      <div className="space-y-2 border-l-2 border-brand-500/40 pl-3">
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
          <BookOpen className="h-3 w-3" /> Verse
        </p>
        <p className="arabic-text text-base leading-[2.2] text-zinc-200" dir="rtl">{guidance.verse.arabic}</p>
        <p className="text-xs italic leading-relaxed text-zinc-400">“{guidance.verse.translation}”</p>
        <p className="text-[10px] text-zinc-600">{guidance.verse.reference}</p>
      </div>

      <div className="space-y-1.5 border-l-2 border-zinc-600/40 pl-3">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Hadith</p>
        <p className="text-xs italic leading-relaxed text-zinc-400">“{guidance.hadith.text}”</p>
        <p className="text-[10px] text-zinc-600">{guidance.hadith.source}</p>
      </div>

      <div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Today’s Actions</p>
        <div className="space-y-1.5">
          {guidance.actionItems.map((item, index) => (
            <div key={`${index}-${item}`} className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" strokeWidth={2} />
              <p className="text-xs leading-relaxed text-zinc-400">{item}</p>
            </div>
          ))}
        </div>
      </div>

      <p className="text-right text-[10px] text-zinc-700">
        Generated {new Date(guidance.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </p>
    </div>
  );
}
