'use client';

import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileUp, Trash2 } from 'lucide-react';
import { plannerRequest } from '@/lib/planner/client';

interface ImportIssue {
  row: number;
  column: string;
  reason: string;
}

interface OverlapWarning {
  row: number;
  date: string;
  kind: 'prayer' | 'commitment';
  reason: string;
}

interface PreviewResult {
  batchId: string | null;
  filename: string;
  preview: {
    counts: {
      rows: number;
      commitments: number;
      holidays: number;
      created: number;
      skipped: number;
      errors: number;
    };
    errors: ImportIssue[];
    duplicateWarnings: Array<{ row: number; reason: string }>;
    overlapWarnings: OverlapWarning[];
  };
  duplicate: { filename: string; createdAt: string; rowCount: number } | null;
}

interface ImportBatch {
  id: string;
  filename: string;
  status: 'pending' | 'done' | 'failed';
  rowCount: number;
  createdCount: number;
  skippedCount: number;
  errorCount: number;
  createdAt: string;
  completedAt: string | null;
}

interface DeleteCounts {
  commitments: number;
  exceptions: number;
}

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString() : 'date unavailable';
}

export default function PlannerImportPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [deleteState, setDeleteState] = useState<{ batch: ImportBatch; counts: DeleteCounts } | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refreshBatches = useCallback(async () => {
    const result = await plannerRequest<{ batches: ImportBatch[] }>(
      '/api/planner/import/batches',
      { cache: 'no-store' }
    );
    setBatches(result.batches);
  }, []);

  useEffect(() => {
    refreshBatches()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Unable to load imports.'))
      .finally(() => setLoading(false));
  }, [refreshBatches]);

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    setPreview(null);
    setMessage(null);
  }

  async function createPreview() {
    if (!file) return;
    setPreviewing(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      form.set('file', file);
      setPreview(await plannerRequest<PreviewResult>('/api/planner/import/preview', {
        method: 'POST',
        body: form,
      }));
      await refreshBatches();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to preview this CSV.');
    } finally {
      setPreviewing(false);
    }
  }

  async function confirmImport() {
    if (!file || !preview?.batchId) return;
    setConfirming(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('batchId', preview.batchId);
      const result = await plannerRequest<{
        created: number;
        skipped: number;
        errors: number;
      }>('/api/planner/import/confirm', { method: 'POST', body: form });
      setMessage(`Created ${result.created} commitment(s), skipped ${result.skipped} row(s), and found ${result.errors} error(s).`);
      setFile(null);
      setPreview(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await refreshBatches();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to confirm this import.');
      await refreshBatches().catch(() => undefined);
    } finally {
      setConfirming(false);
    }
  }

  async function requestDelete(batch: ImportBatch) {
    setError(null);
    try {
      const result = await plannerRequest<{ confirmRequired?: boolean; counts: DeleteCounts }>(
        `/api/planner/import/batches/${batch.id}`,
        { method: 'DELETE' }
      );
      if (result.confirmRequired) setDeleteState({ batch, counts: result.counts });
      else await refreshBatches();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to prepare batch deletion.');
    }
  }

  async function confirmDelete() {
    if (!deleteState) return;
    setDeleting(true);
    setError(null);
    try {
const result = await plannerRequest<{ counts: DeleteCounts }>(
  `/api/planner/import/batches/${deleteState.batch.id}`,
  {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  }
);

setMessage(
  `Deleted ${result.counts.commitments} commitment(s) and ${result.counts.exceptions} holiday exception(s).`
);
      if (preview?.batchId === deleteState.batch.id) setPreview(null);
      setDeleteState(null);
      await refreshBatches();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete this batch.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-300">{error}</p>}
      {message && <p role="status" className="text-sm text-brand-300">{message}</p>}

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-200">Import planner commitments</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Preview a timetable or event CSV before adding commitments. Holiday rows cancel matching lecture occurrences.
          </p>
        </div>
        <a
          href="/api/planner/import/template"
          className="inline-flex items-center gap-2 text-sm text-brand-300 hover:text-brand-200"
        >
          <Download size={16} /> Download CSV template
        </a>
        <label className="block">
          <span className="label">CSV file (up to 1 MB)</span>
          <input
            ref={fileInputRef}
            type="file"
            disabled={previewing || confirming}
            accept=".csv,text/csv"
            onChange={onFileChange}
            className="input file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-1 file:text-sm file:text-zinc-300"
          />
        </label>
        {file && <p className="text-xs text-zinc-500">{file.name} · {(file.size / 1024).toFixed(1)} KB</p>}
        <button type="button" onClick={() => void createPreview()} disabled={!file || previewing} className="btn-primary">
          <FileUp className="mr-1 inline" size={16} />
          {previewing ? 'Preparing preview…' : 'Preview CSV'}
        </button>
      </section>

      {preview && (
        <section className="card space-y-4 p-5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-200">Preview · {preview.filename}</h2>
            <p className="mt-1 text-xs text-zinc-500">
              {preview.preview.counts.rows} rows · {preview.preview.counts.created} commitments to add · {preview.preview.counts.holidays} holiday rows · {preview.preview.counts.skipped} skipped · {preview.preview.counts.errors} issue(s)
            </p>
          </div>
          {preview.duplicate && (
            <p role="status" className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-200">
              This CSV content was imported before as {preview.duplicate.filename} on {formatDate(preview.duplicate.createdAt)}. No new import batch was created.
            </p>
          )}
          {preview.preview.errors.length > 0 && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
              <p className="text-xs font-medium text-amber-200">Invalid rows will be skipped:</p>
              {preview.preview.errors.slice(0, 100).map((item, index) => (
                <p key={`${item.row}-${item.column}-${index}`} className="text-xs text-amber-100/70">
                  Row {item.row}, {item.column}: {item.reason}
                </p>
              ))}
              {preview.preview.errors.length > 100 && <p className="text-xs text-amber-100/70">Additional issues omitted.</p>}
            </div>
          )}
          {preview.preview.duplicateWarnings.length > 0 && (
            <div className="rounded-xl border border-zinc-800 p-3">
              <p className="text-xs font-medium text-zinc-300">Already present or repeated holiday rows:</p>
              {preview.preview.duplicateWarnings.slice(0, 100).map((item) => (
                <p key={`${item.row}-${item.reason}`} className="mt-1 text-xs text-zinc-500">
                  Row {item.row}: {item.reason}
                </p>
              ))}
            </div>
          )}
          {preview.preview.overlapWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
              <p className="text-xs font-medium text-amber-200">Overlap warnings:</p>
              {preview.preview.overlapWarnings.slice(0, 100).map((item, index) => (
                <p key={`${item.row}-${item.date}-${item.kind}-${index}`} className="mt-1 text-xs text-amber-100/70">
                  Row {item.row}, {item.date}: {item.reason}
                </p>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => void confirmImport()}
            disabled={!preview.batchId || confirming || preview.preview.counts.created + preview.preview.counts.holidays === 0}
            className="btn-primary"
          >
            {confirming ? 'Importing…' : 'Confirm import'}
          </button>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">Import history</h2>
          <button type="button" onClick={() => void refreshBatches()} className="text-xs text-brand-300">Refresh</button>
        </div>
        {loading ? <p className="text-sm text-zinc-500">Loading imports…</p> : batches.length === 0 ? (
          <p className="card p-4 text-sm text-zinc-500">No imports yet.</p>
        ) : batches.map((batch) => (
          <div key={batch.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-zinc-200">{batch.filename}</p>
              <p className="mt-1 text-xs text-zinc-500">
                {batch.status} · {batch.rowCount} rows · {batch.createdCount} commitments created · {batch.skippedCount} skipped · {batch.errorCount} errors
              </p>
              <p className="mt-1 text-xs text-zinc-600">{formatDate(batch.completedAt ?? batch.createdAt)}</p>
            </div>
            <button
              type="button"
              onClick={() => void requestDelete(batch)}
              aria-label={`Delete ${batch.filename} import`}
              className="rounded-lg p-2 text-zinc-600 hover:bg-red-500/10 hover:text-red-300"
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </section>

      {deleteState && (
        <div role="dialog" aria-modal="true" aria-labelledby="delete-planner-batch-title" className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
          <div className="card w-full max-w-md space-y-4 p-5">
            <h2 id="delete-planner-batch-title" className="font-semibold text-zinc-100">Delete planner import?</h2>
            <p className="text-sm text-zinc-400">
              This removes {deleteState.counts.commitments} commitment(s) and {deleteState.counts.exceptions} holiday exception(s) created by this batch.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteState(null)} className="btn-secondary">Cancel</button>
              <button type="button" onClick={() => void confirmDelete()} disabled={deleting} className="rounded-xl bg-red-500 px-4 py-2 font-medium text-white disabled:opacity-50">
                {deleting ? 'Deleting…' : 'Delete batch'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
