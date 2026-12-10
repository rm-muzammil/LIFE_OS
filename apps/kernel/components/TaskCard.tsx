'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { Check, Flag, RotateCcw } from 'lucide-react';
import { getTaskProvincePresentation } from '@/lib/task-province-presentation';
import type { ScheduledTask } from '@/lib/types';

export default function TaskCard({
  task,
  onMarkDone,
  onSkip,
  onUndo,
  overdue = false,
}: {
  task: ScheduledTask;
  onMarkDone: (id: string) => void;
  onSkip?: (id: string) => void;
  onUndo?: (id: string) => void;
  overdue?: boolean;
}) {
  const isMissed = task.status === 'missed';
  const isDone = task.status === 'done';
  const isSkipped = task.status === 'skipped';
  const isRescheduled = task.status === 'rescheduled';
  const isNonActionable = task.kind === 'commitment' || task.locked === true;
  const province = getTaskProvincePresentation(task.province);

  return (
    <div
      className={clsx(
        'flex items-start gap-3 rounded-xl border px-4 py-3',
        isMissed
          ? 'border-red-900/50 bg-red-950/20'
          : isDone || isSkipped
          ? 'border-zinc-900 bg-zinc-950/40 opacity-60'
          : 'border-zinc-900 bg-zinc-900/40'
      )}
    >
      {task.href ? (
        <Link
          href={task.href}
          className="mt-0.5 shrink-0 rounded-lg border border-zinc-800 px-2.5 py-1 text-[10px] text-zinc-300 hover:border-zinc-700"
        >
          Open
        </Link>
      ) : !isNonActionable && (
        <button
          onClick={() => onMarkDone(task.id)}
          disabled={isDone || isSkipped}
          className={clsx(
            'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
            isDone
              ? 'border-brand-500 bg-brand-500 text-zinc-950'
              : isMissed
              ? 'border-red-800 text-red-800'
              : 'border-zinc-700 text-transparent hover:border-brand-400'
          )}
        >
          <Check size={12} strokeWidth={3} />
        </button>
      )}

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-zinc-100">{task.title}</span>
          <span className={clsx('px-1.5 py-0.5 rounded text-[10px] font-medium', province.className)}>
            {province.label}
          </span>
          {isMissed && (
            <span className="flex items-center gap-1 text-[10px] font-medium text-red-500">
              <Flag size={10} /> missed
            </span>
          )}
          {isSkipped && <span className="text-[10px] font-medium text-zinc-500">skipped</span>}
          {overdue && <span className="text-[10px] font-medium text-amber-500">Overdue</span>}
          {isRescheduled && task.originalTime && (
            <span className="flex items-center gap-1 text-[10px] text-zinc-600">
              <RotateCcw size={10} />
              <span className="line-through">{task.originalTime}</span> → {task.time}
            </span>
          )}
        </div>
        {task.description && <p className="text-xs text-zinc-500 mt-0.5">{task.description}</p>}
        <p className="text-[11px] text-zinc-600 mt-1">
          {task.timeLabel} · {task.startTime ?? task.time}
          {task.endTime ? `–${task.endTime}` : ''} PKT
        </p>
      </div>
      {task.source === 'planner' && !isNonActionable && !isDone && !isSkipped && onSkip && (
        <button
          onClick={() => onSkip(task.id)}
          className="mt-0.5 text-[10px] text-zinc-600 hover:text-zinc-300"
        >
          Skip
        </button>
      )}
      {isDone && !isNonActionable && !task.href && onUndo && (
        <button
          onClick={() => onUndo(task.id)}
          className="mt-0.5 text-[10px] text-zinc-600 hover:text-zinc-300"
        >
          Undo
        </button>
      )}
    </div>
  );
}
