'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import type { ScheduledTask, TaskStatus } from '@/lib/types';

interface TodayResponse {
  exists: boolean;
  visible?: ScheduledTask[];
  done?: ScheduledTask[];
  currentPrayerWindow?: string | null;
}

interface GenerateResponse {
  confirmationRequired?: boolean;
  prompt?: string;
}

export default function DashboardTodayCard({ onTicked }: { onTicked: () => Promise<void> }) {
  const [data, setData] = useState<TodayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [faithSyncWarning, setFaithSyncWarning] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch('/api/scheduler/today', { cache: 'no-store' });
      const result = await response.json() as TodayResponse & { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to load today’s schedule.');
      setData(result);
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

  async function generate() {
    setRegenerating(true);
    setError(null);
    try {
      const request = async (confirmedReplaceAi?: boolean) => {
        const response = await fetch('/api/scheduler/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            force: true,
            mode: 'full',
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

  const visible = data?.visible ?? [];
  const done = data?.done ?? [];
  const controlsDisabled = loading || refreshing || regenerating || actionId !== null;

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

      {!loading && data?.exists && visible.length === 0 && (
        <p className="text-sm text-zinc-500">No schedule items are visible right now.</p>
      )}

      {!loading && visible.length > 0 && (
        <ul className="space-y-2">
          {visible.map((task) => (
            <li
              key={task.id}
              className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-200">{task.title}</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {task.timeLabel} · {task.startTime ?? task.time} PKT
                </p>
              </div>
              {!task.locked && task.kind !== 'commitment' && (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, 'done')}
                    disabled={controlsDisabled}
                    className="flex items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-1.5 text-xs font-medium text-zinc-950 disabled:opacity-50"
                  >
                    {actionId === task.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, 'skipped')}
                    disabled={controlsDisabled}
                    className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
                  >
                    Skip
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!loading && done.length > 0 && (
        <details className="rounded-xl border border-zinc-800">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-zinc-500">
            Completed today ({done.length})
          </summary>
          <ul className="space-y-2 border-t border-zinc-800 p-3">
            {done.map((task) => (
              <li key={task.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-500">{task.title}</span>
                {!task.locked && task.kind !== 'commitment' && (
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, 'pending')}
                    disabled={controlsDisabled}
                    className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
                  >
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
