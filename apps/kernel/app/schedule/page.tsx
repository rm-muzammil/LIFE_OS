'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { RefreshCw, Loader2 } from 'lucide-react';
import TaskCard from '@/components/TaskCard';
import type { ScheduledTask } from '@/lib/types';

interface TodayResponse {
  date: string;
  exists: boolean;
  tasks?: ScheduledTask[];
  generationError?: string | null;
  generatedAt?: string;
  plannerMode?: boolean;
  prayerSource?: 'auto' | 'manual' | 'default' | 'cache';
  degraded?: boolean;
  visible: ScheduledTask[];
  missed: ScheduledTask[];
  upcoming: ScheduledTask[];
  done: ScheduledTask[];
  skipped?: ScheduledTask[];
  commitments?: ScheduledTask[];
  notes?: { id: string; date: string; role: string; content: string }[];
  prayerTimes: Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', string>>;
}

type DroppedScheduleItem = {
  title: string;
  reason: 'no-gap' | 'no-window' | 'daily-cap' | 'focus-cap' | 'overbooked';
  minutes: number;
};

interface GenerateResponse {
  confirmationRequired?: boolean;
  prompt?: string;
  dropped?: DroppedScheduleItem[];
}

const DROP_REASON_LABELS: Record<DroppedScheduleItem['reason'], string> = {
  'no-gap': 'No gap',
  'no-window': 'No free time in its window',
  'daily-cap': 'Daily cap',
  'focus-cap': 'Focus cap',
  overbooked: 'Overbooked',
};

function groupByWindow(
  tasks: ScheduledTask[],
  prayerTimes?: TodayResponse['prayerTimes']
) {
  const windows: { label: string; tasks: ScheduledTask[] }[] = [
    { label: 'Before Fajr', tasks: [] },
    { label: 'Fajr → Dhuhr', tasks: [] },
    { label: 'Dhuhr → Asr', tasks: [] },
    { label: 'Asr → Maghrib', tasks: [] },
    { label: 'Maghrib → Isha', tasks: [] },
    { label: 'After Isha', tasks: [] },
  ];
  const toMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const completePrayerTimes = prayerTimes &&
    ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].every((name) =>
      typeof prayerTimes[name as keyof NonNullable<TodayResponse['prayerTimes']>] === 'string'
    )
    ? prayerTimes as Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', string>
    : null;
  for (const task of tasks) {
    const time = task.startTime ?? task.time;
    const minute = toMin(time);
    const label = completePrayerTimes
      ? minute < toMin(completePrayerTimes.fajr)
        ? 'Before Fajr'
        : minute < toMin(completePrayerTimes.dhuhr)
          ? 'Fajr → Dhuhr'
          : minute < toMin(completePrayerTimes.asr)
            ? 'Dhuhr → Asr'
            : minute < toMin(completePrayerTimes.maghrib)
              ? 'Asr → Maghrib'
              : minute < toMin(completePrayerTimes.isha)
                ? 'Maghrib → Isha'
                : 'After Isha'
      : task.timeLabel.includes('Fajr')
        ? task.time && toMin(task.time) < 300
          ? 'Before Fajr'
          : 'Fajr → Dhuhr'
        : task.timeLabel.includes('Dhuhr')
          ? 'Fajr → Dhuhr'
          : task.timeLabel.includes('Asr')
            ? 'Dhuhr → Asr'
            : task.timeLabel.includes('Maghrib')
              ? 'Asr → Maghrib'
              : task.timeLabel.includes('Isha')
                ? 'Maghrib → Isha'
                : 'After Isha';
    const bucket = windows.find((w) => w.label === label) ?? windows[windows.length - 1];
    bucket.tasks.push(task);
  }
  if (completePrayerTimes) {
    for (const window of windows) {
      window.tasks.sort((first, second) =>
        toMin(first.startTime ?? first.time) - toMin(second.startTime ?? second.time)
      );
    }
  }
  return windows.filter((w) => w.tasks.length > 0);
}

function taskMinuteOfDay(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function isTaskOverdue(task: ScheduledTask, nowPKTMinute: number): boolean {
  if (task.kind === 'commitment') return false;
  if (task.status !== 'pending' && task.status !== 'rescheduled') return false;
  const start = taskMinuteOfDay(task.startTime ?? task.time);
  const end = taskMinuteOfDay(task.endTime);
  return start !== null && end !== null && start <= nowPKTMinute && end <= nowPKTMinute;
}

export default function SchedulePage() {
  const [data, setData] = useState<TodayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);
  const [dropped, setDropped] = useState<DroppedScheduleItem[]>([]);
  const [notes, setNotes] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/scheduler/today', { cache: 'no-store' });
    const json = (await res.json()) as TodayResponse;
    setData(json);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, 60_000); // refresh every minute for time-based visibility
    return () => clearInterval(interval);
  }, [load]);

  async function markDone(id: string) {
    setData((prev) =>
      prev
        ? {
            ...prev,
            visible: prev.visible.map((t) => (t.id === id ? { ...t, status: 'done' } : t)),
          }
        : prev
    );
    await fetch(`/api/scheduler/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    });
    load();
  }

  async function regenerate(mode: 'full' | 'from-now' = 'full') {
    setRegenerating(true);
    const response = await fetch('/api/scheduler/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true, mode }),
    });
    let result = await response.json() as GenerateResponse;
    if (result.confirmationRequired && window.confirm(
      result.prompt ?? "Replace today's pending AI items with the planner's plan?"
    )) {
      const confirmedResponse = await fetch('/api/scheduler/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true, mode, confirmedReplaceAi: true }),
      });
      result = await confirmedResponse.json() as GenerateResponse;
    }
    setDropped(result.dropped ?? []);
    await load();
    setRegenerating(false);
  }

  async function markSkipped(id: string) {
    await fetch(`/api/scheduler/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'skipped' }),
    });
    await load();
  }

  async function undoDone(id: string) {
    await fetch(`/api/scheduler/tasks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pending' }),
    });
    await load();
  }

  async function submitNotes() {
    if (!notes.trim()) return;
    setSavingNotes(true);
    await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: notes.trim(), feedsSchedule: true }),
    });
    setNotes('');
    setSavingNotes(false);
  }

  const allActive = data
    ? [...data.visible, ...data.upcoming, ...(data.commitments ?? [])]
    : [];
  const windows = groupByWindow(allActive, data?.plannerMode ? data.prayerTimes : undefined);
  const noTrackOrRoadmapTasks = Boolean(
    data?.plannerMode &&
    data.tasks &&
    !data.tasks.some((task) =>
      task.source === 'planner' && (task.kind === 'track' || task.kind === 'roadmap')
    )
  );
  const now = new Date();
  const pktNow = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const nowPKTMinute = taskMinuteOfDay(pktNow) ?? 0;

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 pb-24 md:pb-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Today's Schedule</h1>
          <p className="text-xs text-zinc-600 mt-1">
            {now.toLocaleDateString('en-US', { timeZone: 'Asia/Karachi', weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
        </div>
        <button
          onClick={() => regenerate('full')}
          disabled={regenerating}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 transition-colors"
        >
          {regenerating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          Regenerate
        </button>
        {data?.plannerMode && (
          <button
            onClick={() => regenerate('from-now')}
            disabled={regenerating}
            className="ml-2 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 disabled:opacity-40 transition-colors"
          >
            Replan from now
          </button>
        )}
      </div>

      {!loading && data?.plannerMode && (dropped.length > 0 || noTrackOrRoadmapTasks) && (
        <div className="mb-6">
          {dropped.length > 0 && (
            <details className="rounded-lg border border-zinc-900 bg-zinc-900/40 px-4 py-2">
              <summary className="cursor-pointer text-xs font-medium text-zinc-400">
                Not scheduled today ({dropped.length})
              </summary>
              <ul className="mt-2 space-y-1">
                {dropped.map((item, index) => (
                  <li key={`${item.title}-${index}`} className="text-xs text-zinc-500">
                    {item.title} — {DROP_REASON_LABELS[item.reason]} ({item.minutes} min)
                  </li>
                ))}
              </ul>
            </details>
          )}
          {noTrackOrRoadmapTasks && (
            <p className="mt-2 text-xs text-zinc-500">
              Check Planner &gt; Tracks and your roadmap due dates.
            </p>
          )}
        </div>
      )}

      {loading && <p className="text-sm text-zinc-600">Loading...</p>}

      {!loading && data && !data.exists && (
        <div className="rounded-xl border border-zinc-900 bg-zinc-900/40 p-6 text-center">
          <p className="text-sm text-zinc-400 mb-3">No schedule generated for today yet.</p>
          <button
            onClick={() => regenerate('full')}
            disabled={regenerating}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-zinc-950"
          >
            {regenerating ? 'Generating...' : 'Generate Now'}
          </button>
        </div>
      )}

      {!loading && data?.generationError && (
        data.generationError.includes('Gemini') && !data.plannerMode ? (
          <div className="mb-4 rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-sm text-amber-200">
            <p>
              Your AI schedule needs a working Gemini key. You can add one in Settings, or turn on Plan my day automatically in Planner settings, which needs no key.
            </p>
            <div className="mt-3 flex flex-wrap gap-4 text-xs font-medium">
              <Link href="/settings" className="text-amber-300 underline underline-offset-4">
                Settings
              </Link>
              <Link href="/planner/settings" className="text-amber-300 underline underline-offset-4">
                Planner settings
              </Link>
            </div>
            <details className="mt-3 text-xs text-amber-400/80">
              <summary className="cursor-pointer">Details</summary>
              <p className="mt-2 break-words">{data.generationError}</p>
            </details>
          </div>
        ) : (
          <div className="mb-4 rounded-lg border border-amber-900/50 bg-amber-950/20 px-4 py-2 text-xs text-amber-500">
            Last generation had an issue: {data.generationError}
          </div>
        )
      )}

      {!loading && data?.plannerMode && (data.prayerSource === 'default' || data.degraded) && (
        <p className="mb-4 text-xs text-amber-500">
          Prayer times are not configured, using defaults. Set your city or times in Planner settings.
        </p>
      )}

      {!loading && data && data.missed.length > 0 && (
        <div className="mb-6">
          <p className="text-xs font-medium text-red-500 mb-2">Missed today</p>
          <div className="space-y-2">
            {data.missed.map((t) => (
              <TaskCard key={t.id} task={t} onMarkDone={markDone} onSkip={markSkipped} />
            ))}
          </div>
        </div>
      )}

      {!loading &&
        windows.map((w) => (
          <div key={w.label} className="mb-6">
            <p className="text-xs font-medium text-zinc-600 mb-2">{w.label}</p>
            <div className="space-y-2">
              {w.tasks.map((t) => (
                <TaskCard
                  key={t.id}
                  task={t}
                  onMarkDone={markDone}
                  onSkip={markSkipped}
                  overdue={data?.plannerMode === true && isTaskOverdue(t, nowPKTMinute)}
                />
              ))}
            </div>
          </div>
        ))}

      {!loading && data && data.done.length > 0 && (
        <div className="mb-6">
          <p className="text-xs font-medium text-zinc-700 mb-2">Done</p>
          <div className="space-y-2">
            {data.done.map((t) => (
              <TaskCard key={t.id} task={t} onMarkDone={markDone} onUndo={undoDone} />
            ))}
          </div>
        </div>
      )}

      {!loading && data?.plannerMode && (data.skipped?.length ?? 0) > 0 && (
        <div className="mb-6">
          <p className="text-xs font-medium text-zinc-700 mb-2">Skipped</p>
          <div className="space-y-2">
            {data.skipped?.map((t) => (
              <TaskCard key={t.id} task={t} onMarkDone={markDone} onSkip={markSkipped} />
            ))}
          </div>
        </div>
      )}

      {!loading && data?.plannerMode && (data.notes?.length ?? 0) > 0 && (
        <div className="mt-8 rounded-xl border border-zinc-900 bg-zinc-900/40 p-4">
          <p className="text-xs font-medium text-zinc-400 mb-2">Schedule notes (read-only)</p>
          <ul className="space-y-2">
            {data.notes?.map((note) => (
              <li key={note.id} className="text-xs text-zinc-500">
                <span className="text-zinc-600">{note.date} · {note.role}</span>
                <p className="mt-0.5 whitespace-pre-wrap text-zinc-400">{note.content}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8 rounded-xl border border-zinc-900 bg-zinc-900/40 p-4">
        <p className="text-xs font-medium text-zinc-400 mb-2">Notes for tomorrow's schedule</p>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. add gym at 4pm, move deep work earlier..."
          rows={2}
          className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-700 focus:outline-none focus:border-brand-500"
        />
        <button
          onClick={submitNotes}
          disabled={savingNotes || !notes.trim()}
          className="mt-2 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40 transition-colors"
        >
          {savingNotes ? 'Saving...' : 'Save note'}
        </button>
      </div>
    </div>
  );
}
