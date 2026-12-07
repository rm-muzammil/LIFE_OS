'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react';
import { getDashboardTodayGroups } from '@/lib/dashboard-today';
import { nowPKT } from '@/lib/time';
import { getTaskProvincePresentation } from '@/lib/task-province-presentation';
import type { ScheduledTask, TaskStatus } from '@/lib/types';

interface TodayResponse {
  exists: boolean;
  tasks?: ScheduledTask[];
  plannerMode?: boolean;
  currentPrayerWindow?: string | null;
}

interface GenerateResponse {
  confirmationRequired?: boolean;
  prompt?: string;
}

const MAX_EXPANDED_ROWS = 5;

function timeRange(task: ScheduledTask): string {
  const start = task.startTime ?? task.time;
  return task.endTime ? `${start}–${task.endTime}` : `${start} PKT`;
}

export default function DashboardTodayCard({ onTicked }: { onTicked: () => Promise<void> }) {
  const [data, setData] = useState<TodayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [faithSyncWarning, setFaithSyncWarning] = useState(false);
  const [nowMinute, setNowMinute] = useState(() => {
    const now = nowPKT();
    return now.getHours() * 60 + now.getMinutes();
  });
  const [earlierExpanded, setEarlierExpanded] = useState(false);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch('/api/scheduler/today', { cache: 'no-store' });
      const result = await response.json() as TodayResponse & { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to load today’s schedule.');
      setData(result);
      setNowMinute(() => {
        const now = nowPKT();
        return now.getHours() * 60 + now.getMinutes();
      });
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load today’s schedule.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => { void load(); }, 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  async function generate(mode: 'full' | 'from-now' = 'full') {
    setRegenerating(true);
    setError(null);
    try {
      const request = async (confirmedReplaceAi?: boolean) => {
        const response = await fetch('/api/scheduler/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            force: true,
            mode,
            ...(confirmedReplaceAi === undefined ? {} : { confirmedReplaceAi }),
          }),
        });
        const result = await response.json() as GenerateResponse & { error?: string };
        if (!response.ok) throw new Error(result.error ?? 'Unable to generate today’s schedule.');
        return result;
      };

      let result = await request();
      if (result.confirmationRequired) {
        const confirmed = window.confirm(
          result.prompt ?? "Replace today's pending AI items with the planner's plan?"
        );
        if (!confirmed) {
          await load();
          return;
        }
        result = await request(true);
      }
      if (result.confirmationRequired) {
        setError('Schedule generation still needs confirmation.');
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to generate today’s schedule.');
    } finally {
      setRegenerating(false);
    }
  }

  async function updateTask(
    id: string,
    status: Extract<TaskStatus, 'done' | 'pending' | 'skipped'>
  ) {
    setActionId(id);
    setError(null);
    setFaithSyncWarning(false);
    try {
      const response = await fetch(`/api/scheduler/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const result = await response.json() as { error?: string; faithSync?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to update this schedule item.');
      setFaithSyncWarning(result.faithSync === 'failed');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update this schedule item.');
    } finally {
      try {
        await load();
        await onTicked();
      } catch {
        setError('The schedule was updated, but dashboard scores could not be refreshed.');
      } finally {
        setActionId(null);
      }
    }
  }

  const groups = getDashboardTodayGroups(data?.tasks ?? [], nowMinute);
  const primaryRows = groups.nowAndNext;
  const rowBudget = Math.max(0, MAX_EXPANDED_ROWS - primaryRows.length);
  const earlierRows = earlierExpanded ? groups.earlier.slice(0, rowBudget) : [];
  const completedRows = completedExpanded
    ? groups.completed.slice(0, Math.max(0, rowBudget - earlierRows.length))
    : [];
  const controlsDisabled = loading || refreshing || regenerating || actionId !== null;

  function taskRow(task: ScheduledTask, undo = false) {
    const province = getTaskProvincePresentation(task.province);
    return (
      <li
        key={task.id}
        className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-sm font-medium text-zinc-200">{task.title}</p>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${province.className}`}>
              {province.label}
            </span>
          </div>
          {task.href && task.description && (
            <p className="mt-0.5 text-[11px] text-zinc-500">{task.description}</p>
          )}
          <p className="mt-0.5 text-[11px] text-zinc-500">{task.timeLabel} · {timeRange(task)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {task.href ? (
            <Link
              href={task.href}
              className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-700"
            >
              Open
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void updateTask(task.id, undo ? 'pending' : 'done')}
              disabled={controlsDisabled}
              className="flex items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-1.5 text-xs font-medium text-zinc-950 disabled:opacity-50"
            >
              {actionId === task.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              {undo ? 'Undo' : 'Done'}
            </button>
          )}
          {!undo && (
            <button
              type="button"
              onClick={() => void updateTask(task.id, 'skipped')}
              disabled={controlsDisabled}
              className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
            >
              Skip
            </button>
          )}
        </div>
      </li>
    );
  }

  return (
    <section aria-label="Today" className="card space-y-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-200">Today</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Current prayer window: {data?.currentPrayerWindow ?? 'Prayer times unavailable'}
          </p>
        </div>
        {data?.exists && (
          <button
            type="button"
            onClick={() => void generate()}
            disabled={controlsDisabled}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
          >
            {regenerating
              ? <Loader2 size={13} className="animate-spin" />
              : <RefreshCw size={13} />}
            Regenerate
          </button>
        )}
      </div>

      {loading && <p role="status" className="text-sm text-zinc-500">Loading today’s schedule…</p>}
      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      {faithSyncWarning && (
        <p role="status" className="text-xs text-amber-300">
          Schedule item saved, but Faith did not sync. Please try again later.
        </p>
      )}

      {!loading && data && !data.exists && (
        <div className="rounded-xl border border-dashed border-zinc-800 p-4 text-center">
          <p className="mb-3 text-sm text-zinc-500">No schedule generated for today yet.</p>
          <button
            type="button"
            onClick={() => void generate()}
            disabled={controlsDisabled}
            className="btn-primary inline-flex items-center gap-2"
          >
            {regenerating && <Loader2 size={14} className="animate-spin" />}
            Generate
          </button>
        </div>
      )}

      {!loading && data?.exists && (
        <>
          <section aria-label="Now and next" className="space-y-2">
            <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Now / next</h3>
            {primaryRows.length > 0 ? (
              <ul className="space-y-2">{primaryRows.map((task) => taskRow(task))}</ul>
            ) : (
              <p className="text-sm text-zinc-500">No items scheduled for now or next.</p>
            )}
          </section>

          {groups.earlier.length > 0 && (
            <section className="rounded-xl border border-zinc-800">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  aria-expanded={earlierExpanded}
                  onClick={() => setEarlierExpanded((value) => !value)}
                  className="flex min-w-0 items-center gap-2 text-left text-xs font-medium text-zinc-500"
                >
                  {earlierExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  Earlier today ({groups.earlier.length})
                </button>
                {data.plannerMode && (
                  <button
                    type="button"
                    onClick={() => void generate('from-now')}
                    disabled={controlsDisabled}
                    className="shrink-0 rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
                  >
                    {regenerating ? <Loader2 size={12} className="inline animate-spin" /> : null}
                    Replan from now
                  </button>
                )}
              </div>
              {earlierExpanded && (
                <div className="space-y-2 border-t border-zinc-800 p-3">
                  {earlierRows.length > 0
                    ? <ul className="space-y-2">{earlierRows.map((task) => taskRow(task))}</ul>
                    : <p className="text-xs text-zinc-600">No more rows fit in the expanded view.</p>}
                  {earlierRows.length < groups.earlier.length && (
                    <p className="text-[11px] text-zinc-600">Showing {earlierRows.length} of {groups.earlier.length} to keep this card concise.</p>
                  )}
                </div>
              )}
            </section>
          )}

          {groups.completed.length > 0 && (
            <section className="rounded-xl border border-zinc-800">
              <button
                type="button"
                aria-expanded={completedExpanded}
                onClick={() => setCompletedExpanded((value) => !value)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-zinc-500"
              >
                {completedExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                Completed today ({groups.completed.length})
              </button>
              {completedExpanded && (
                <div className="space-y-2 border-t border-zinc-800 p-3">
                  {completedRows.length > 0
                    ? <ul className="space-y-2">{completedRows.map((task) => taskRow(task, true))}</ul>
                    : <p className="text-xs text-zinc-600">No more rows fit in the expanded view.</p>}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
