'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Check, Save } from 'lucide-react';
import { jsonBody, plannerRequest } from '@/lib/planner/client';
import type { PlannerSettings, PrayerTimesResult } from '@/lib/planner/types';

interface SettingsResponse {
  settings: PlannerSettings;
}

interface PrayerPreviewResponse {
  prayers: PrayerTimesResult;
}

const PRAYERS = [
  ['Fajr', 'fajr', 'fajrOffsetMinutes'],
  ['Dhuhr', 'dhuhr', 'dhuhrOffsetMinutes'],
  ['Asr', 'asr', 'asrOffsetMinutes'],
  ['Maghrib', 'maghrib', 'maghribOffsetMinutes'],
  ['Isha', 'isha', 'ishaOffsetMinutes'],
] as const;

function adjustedTime(time: string, offset: number): string {
  const [hour, minute] = time.split(':').map(Number);
  const total = Math.min(1439, Math.max(0, hour * 60 + minute + offset));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export default function PlannerSettingsPage() {
  const [settings, setSettings] = useState<PlannerSettings | null>(null);
  const [prayerPreview, setPrayerPreview] = useState<PrayerTimesResult | null>(null);
  const [prayerPreviewError, setPrayerPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    plannerRequest<SettingsResponse>('/api/planner/settings', { cache: 'no-store' })
      .then(({ settings: value }) => { if (active) setSettings(value); })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load planner settings.');
      })
      .finally(() => { if (active) setLoading(false); });
    plannerRequest<PrayerPreviewResponse>('/api/planner/today', { cache: 'no-store' })
      .then(({ prayers }) => {
        if (active) {
          setPrayerPreview(prayers);
          setPrayerPreviewError(null);
        }
      })
      .catch(() => {
        if (active) setPrayerPreviewError('Calculated prayer times are unavailable right now.');
      });
    return () => { active = false; };
  }, []);

  function update<K extends keyof PlannerSettings>(key: K, value: PlannerSettings[K]) {
    setSettings((current) => current ? { ...current, [key]: value } : current);
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setError(null);
    setSaving(true);
    setSaved(false);
    try {
      const response = await plannerRequest<SettingsResponse>('/api/planner/settings', {
        method: 'PUT',
        ...jsonBody({
          wakeTime: settings.wakeTime,
          sleepTime: settings.sleepTime,
          prayerBlockMinutes: settings.prayerBlockMinutes,
          prayerBufferBeforeMinutes: settings.prayerBufferBeforeMinutes,
          jumuahBlockMinutes: settings.jumuahBlockMinutes,
          breakMinutes: settings.breakMinutes,
          minSessionMinutes: settings.minSessionMinutes,
          prayerAuto: settings.prayerAuto,
          prayerCity: settings.prayerCity,
          prayerCountry: settings.prayerCountry,
          prayerMethod: settings.prayerMethod,
          prayerAsrSchool: settings.prayerAsrSchool,
          fajrOffsetMinutes: settings.fajrOffsetMinutes,
          dhuhrOffsetMinutes: settings.dhuhrOffsetMinutes,
          asrOffsetMinutes: settings.asrOffsetMinutes,
          maghribOffsetMinutes: settings.maghribOffsetMinutes,
          ishaOffsetMinutes: settings.ishaOffsetMinutes,
          engineEnabled: settings.engineEnabled,
          weekStart: settings.weekStart,
          slackPercent: settings.slackPercent,
          defaultTaskMinutes: settings.defaultTaskMinutes,
          preferredSessionMinutes: settings.preferredSessionMinutes,
          stretchEnabled: settings.stretchEnabled,
          stretchCapPercent: settings.stretchCapPercent,
          maxDailyFocusMinutes: settings.maxDailyFocusMinutes,
        }),
      });
      setSettings(response.settings);
      setSaved(true);
      try {
        const preview = await plannerRequest<PrayerPreviewResponse>('/api/planner/today', { cache: 'no-store' });
        setPrayerPreview(preview.prayers);
        setPrayerPreviewError(null);
      } catch {
        setPrayerPreviewError('Settings were saved, but calculated prayer times are unavailable right now.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save planner settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      {loading && <p role="status" className="text-sm text-zinc-500">Loading settings…</p>}
      {error && <p role="alert" className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-300">{error}</p>}
      {settings && (
        <form onSubmit={submit} className="space-y-5">
          <section className="card space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Day boundaries</h2>
              <p className="mt-1 text-xs text-zinc-500">Times are interpreted as Asia/Karachi wall-clock times. Planning ends at midnight.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">Wake time</span>
                <input className="input" type="time" required value={settings.wakeTime} onChange={(event) => update('wakeTime', event.target.value)} />
              </label>
              <label>
                <span className="label">Sleep time</span>
                <input className="input" type="time" required value={settings.sleepTime} onChange={(event) => update('sleepTime', event.target.value)} />
              </label>
            </div>
          </section>

          <section className="card space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Prayer blocks</h2>
              <p className="mt-1 text-xs text-zinc-500">The buffer is placed before each prayer time; block duration follows it.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberInput label="Prayer block duration (minutes)" value={settings.prayerBlockMinutes} min={1} max={360} onChange={(value) => update('prayerBlockMinutes', value)} />
              <NumberInput label="Buffer before prayers (minutes)" value={settings.prayerBufferBeforeMinutes} min={0} max={180} onChange={(value) => update('prayerBufferBeforeMinutes', value)} />
              <NumberInput label="Friday Dhuhr / Jumuah block (minutes)" value={settings.jumuahBlockMinutes} min={1} max={360} onChange={(value) => update('jumuahBlockMinutes', value)} />
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
              <input className="mt-1" type="checkbox" checked={settings.prayerAuto} onChange={(event) => update('prayerAuto', event.target.checked)} />
              <span>
                <span className="block text-sm text-zinc-200">Fetch prayer times automatically</span>
                <span className="mt-1 block text-xs text-zinc-500">Uses Aladhan with your city, country, calculation method, and Asr school.</span>
              </span>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">City</span>
                <input className="input" maxLength={100} value={settings.prayerCity ?? ''} onChange={(event) => update('prayerCity', event.target.value || null)} />
              </label>
              <label>
                <span className="label">Country</span>
                <input className="input" maxLength={100} value={settings.prayerCountry ?? ''} onChange={(event) => update('prayerCountry', event.target.value || null)} />
              </label>
              <NumberInput label="Aladhan method ID" value={settings.prayerMethod} min={0} max={99} onChange={(value) => update('prayerMethod', value)} />
              <label>
                <span className="label">Asr school</span>
                <select className="input" value={settings.prayerAsrSchool} onChange={(event) => update('prayerAsrSchool', Number(event.target.value))}>
                  <option value={0}>Shafi</option>
                  <option value={1}>Hanafi</option>
                </select>
              </label>
            </div>
            <div className="space-y-3">
              <p className="text-xs text-zinc-500">
                Minutes later (+) or earlier (-) than the calculated time, to match your masjid
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {PRAYERS.map(([label, prayer, offsetKey]) => (
                  <NumberInput
                    key={prayer}
                    label={`${label} offset (minutes)`}
                    value={settings[offsetKey]}
                    min={-60}
                    max={60}
                    onChange={(value) => update(offsetKey, value)}
                  />
                ))}
              </div>
              {prayerPreviewError && (
                <p role="status" className="text-xs text-amber-300">{prayerPreviewError}</p>
              )}
              {prayerPreview && (
                <div className="overflow-hidden rounded-xl border border-zinc-800">
                  <div className="grid grid-cols-3 gap-2 bg-zinc-950/60 px-3 py-2 text-[11px] font-medium text-zinc-500">
                    <span>Prayer</span>
                    <span>Calculated</span>
                    <span>Adjusted</span>
                  </div>
                  {PRAYERS.map(([label, prayer, offsetKey]) => {
                    const calculated = prayerPreview.calculatedTimes[prayer];
                    const adjusted = settings.prayerAuto && prayerPreview.source === 'auto'
                      ? adjustedTime(calculated, settings[offsetKey])
                      : calculated;
                    return (
                      <div key={prayer} className="grid grid-cols-3 gap-2 border-t border-zinc-800/70 px-3 py-2 text-xs">
                        <span className="text-zinc-400">{label}</span>
                        <span className="font-mono text-zinc-300">{calculated}</span>
                        <span className="font-mono text-zinc-100">{adjusted}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="card space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Schedule engine</h2>
              <p className="mt-1 text-xs text-zinc-500">Choose how Regenerate creates your schedule.</p>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
              <input className="mt-1" type="checkbox" checked={settings.engineEnabled} onChange={(event) => update('engineEnabled', event.target.checked)} />
              <span>
                <span className="block text-sm text-zinc-200">Plan my day automatically</span>
                <span className="mt-1 block text-xs text-zinc-500">When on, Regenerate on /schedule builds the day from your prayers, timetable and tracks without using Gemini. When off, the old AI schedule is used.</span>
                <span className="mt-1 block text-xs text-amber-400">Turning this on replaces today&apos;s pending AI items on the next Regenerate. The confirmation dialog explains it.</span>
              </span>
            </label>
          </section>

          <section className="card space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Planning preferences</h2>
              <p className="mt-1 text-xs text-zinc-500">Controls week boundaries, session lengths, breaks, and optional stretch sessions.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">Week starts on</span>
                <select className="input" value={settings.weekStart} onChange={(event) => update('weekStart', Number(event.target.value))}>
                  <option value={0}>Sunday</option>
                  <option value={1}>Monday</option>
                  <option value={2}>Tuesday</option>
                  <option value={3}>Wednesday</option>
                  <option value={4}>Thursday</option>
                  <option value={5}>Friday</option>
                  <option value={6}>Saturday</option>
                </select>
              </label>
              <NumberInput label="Slack (% of free time)" value={settings.slackPercent} min={0} max={50} help="Share of free time left unplanned." onChange={(value) => update('slackPercent', value)} />
              <NumberInput label="Default task duration (minutes)" value={settings.defaultTaskMinutes} min={5} max={240} help="Used when a task has no estimate." onChange={(value) => update('defaultTaskMinutes', value)} />
              <NumberInput label="Break between sessions (minutes)" value={settings.breakMinutes} min={0} max={180} onChange={(value) => update('breakMinutes', value)} />
              <NumberInput label="Minimum learning session (minutes)" value={settings.minSessionMinutes} min={1} max={1440} onChange={(value) => update('minSessionMinutes', value)} />
              <NumberInput label="Preferred session length (minutes)" value={settings.preferredSessionMinutes} min={10} max={240} onChange={(value) => update('preferredSessionMinutes', value)} />
              <NumberInput label="Stretch cap (% of weekly target)" value={settings.stretchCapPercent} min={100} max={300} help="Limits each track’s weekly quota plus extras." onChange={(value) => update('stretchCapPercent', value)} />
              <NumberInput label="Maximum daily focus (minutes)" value={settings.maxDailyFocusMinutes} min={60} max={720} help="Caps planned task, quota, and extra focus minutes each day." onChange={(value) => update('maxDailyFocusMinutes', value)} />
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
              <input className="mt-1" type="checkbox" checked={settings.stretchEnabled} onChange={(event) => update('stretchEnabled', event.target.checked)} />
              <span>
                <span className="block text-sm text-zinc-200">Stretch mode</span>
                <span className="mt-1 block text-xs text-zinc-500">Offer remaining capacity as optional extra track sessions after due work and weekly quota sessions.</span>
              </span>
            </label>
          </section>

          <button type="submit" disabled={saving || loading} className="btn-primary flex w-full items-center justify-center gap-2 sm:w-auto">
            {saved ? <Check size={16} /> : <Save size={16} />}
            {saving ? 'Saving…' : saved ? 'Saved' : 'Save settings'}
          </button>
        </form>
      )}
    </div>
  );
}

function NumberInput({
  label,
  value,
  min,
  max,
  help,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  help?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label>
      <span className="label">{label}</span>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        required
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {help && <span className="mt-1 block text-[11px] text-zinc-500">{help}</span>}
    </label>
  );
}
