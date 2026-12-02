'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { formatDistanceToNow, format } from 'date-fns';
import { toast } from 'sonner';
import {
  BellRing,
  CalendarClock,
  CheckCircle2,
  Eye,
  Loader2,
  Mail,
  PauseCircle,
  RotateCcw,
  Smartphone,
  TriangleAlert,
  XCircle,
  Zap,
} from 'lucide-react';
import { auth, db } from '@/lib/firebase';
import { useAuthStore } from '@/store/authStore';
import { cn } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  NOTIFICATION_DEFS,
  NOTIFICATION_GROUPS,
  SETTINGS_DOC,
  STATUS_DOC,
  resolveNotificationSettings,
  type NotificationDef,
  type NotificationKey,
  type NotificationRule,
  type NotificationSettings,
  type ParamDef,
} from '@/lib/notification-settings';

interface CronStatus {
  lastRunAt?: number;
  lastRunSuccess?: boolean;
  lastRunCount?: number;
  lastRunPaused?: boolean;
  lastRunErrors?: Record<string, string>;
}

interface PreviewResult {
  count: number;
  paused: boolean;
  withinSendingHours: boolean;
  log: { job: string; action: string; to: string[] }[];
  errors: Record<string, string>;
}

const HOURS = Array.from({ length: 25 }, (_, h) => h);
const hourLabel = (h: number) => (h === 0 || h === 24 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
        checked ? 'bg-primary' : 'bg-slate-300',
      )}
    >
      <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5' : 'translate-x-0.5')} />
    </button>
  );
}

function ChannelChip({ on, onChange, disabled, icon: Icon, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; icon: any; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
        on ? 'border-primary/30 bg-primary/10 text-primary' : 'border-slate-200 bg-white text-slate-400 line-through',
      )}
    >
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  );
}

export default function NotificationSettingsPanel() {
  const { user } = useAuthStore();
  const [saved, setSaved] = useState<NotificationSettings>(() => resolveNotificationSettings(null));
  const [draft, setDraft] = useState<NotificationSettings>(() => resolveNotificationSettings(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<CronStatus | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const savedRef = useRef<NotificationSettings | null>(null);

  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, SETTINGS_DOC.collection, SETTINGS_DOC.id),
      (snap) => {
        const resolved = resolveNotificationSettings(snap.exists() ? (snap.data() as any) : null);
        const previousSaved = savedRef.current;
        savedRef.current = resolved;
        setSaved(resolved);
        // Follow the database unless the user has unsaved edits (e.g. another admin saved meanwhile)
        setDraft(prev => (!previousSaved || JSON.stringify(prev.rules) === JSON.stringify(previousSaved.rules)
          && prev.paused === previousSaved.paused
          && JSON.stringify(prev.quietHours) === JSON.stringify(previousSaved.quietHours)
          ? resolved
          : prev));
        setLoading(false);
      },
      (error) => {
        console.error('Notification settings load error:', error);
        toast.error('Could not load notification settings.');
        setLoading(false);
      },
    );
    const unsubStatus = onSnapshot(
      doc(db, STATUS_DOC.collection, STATUS_DOC.id),
      (snap) => setStatus(snap.exists() ? (snap.data() as CronStatus) : {}),
      () => setStatus({}),
    );
    return () => {
      unsubSettings();
      unsubStatus();
    };
  }, []);

  const dirty = useMemo(() => {
    const strip = (s: NotificationSettings) => JSON.stringify({ paused: s.paused, quietHours: s.quietHours, rules: s.rules });
    return strip(draft) !== strip(saved);
  }, [draft, saved]);

  const updateRule = (key: NotificationKey, patch: Partial<NotificationRule>) =>
    setDraft(d => ({ ...d, rules: { ...d.rules, [key]: { ...d.rules[key], ...patch } } }));

  const updateParam = (key: NotificationKey, param: string, value: number | boolean) =>
    setDraft(d => ({
      ...d,
      rules: { ...d.rules, [key]: { ...d.rules[key], params: { ...d.rules[key].params, [param]: value } } },
    }));

  const handleSave = async () => {
    if (draft.quietHours.start >= draft.quietHours.end) {
      toast.error('Sending hours: the start time must be before the end time.');
      return;
    }
    setSaving(true);
    try {
      // Normalise (clamps numbers) before saving
      const clean = resolveNotificationSettings(draft);
      await setDoc(doc(db, SETTINGS_DOC.collection, SETTINGS_DOC.id), {
        paused: clean.paused,
        quietHours: clean.quietHours,
        rules: clean.rules,
        updatedAt: Date.now(),
        updatedBy: user?.displayName || user?.email || 'Super Admin',
      });
      toast.success('Notification settings saved. Changes apply within a minute.');
    } catch (error) {
      console.error('Failed to save notification settings:', error);
      toast.error('Failed to save notification settings.');
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async () => {
    if (dirty) toast.info('Preview uses the saved settings — save your changes first to include them.');
    setPreviewing(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/cron/notifications?dryRun=1', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Preview failed');
      setPreview(data);
    } catch (error: any) {
      toast.error(error?.message || 'Could not load the preview.');
    } finally {
      setPreviewing(false);
    }
  };

  const enabledCount = NOTIFICATION_DEFS.filter(d => draft.rules[d.key].enabled).length;
  const staleScheduler = !status?.lastRunAt || Date.now() - status.lastRunAt > 2 * 60 * 60 * 1000;

  if (loading) {
    return (
      <Card className="border-none shadow-sm ring-1 ring-slate-200">
        <CardContent className="py-16 flex items-center justify-center text-slate-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading notification settings…
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Overview & global controls */}
      <Card className="border-none shadow-sm ring-1 ring-slate-200 overflow-hidden">
        <CardHeader className="bg-slate-50/50 border-b pb-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <CardTitle className="text-xl flex items-center gap-2"><BellRing className="h-5 w-5 text-primary" /> Automated Notifications</CardTitle>
              <CardDescription className="mt-1">
                Control which emails and in-app alerts the portal sends automatically. {enabledCount} of {NOTIFICATION_DEFS.length} enabled.
              </CardDescription>
              {saved.updatedAt && (
                <p className="text-[11px] text-slate-400 mt-2">
                  Last changed {formatDistanceToNow(saved.updatedAt, { addSuffix: true })}{saved.updatedBy ? ` by ${saved.updatedBy}` : ''}
                </p>
              )}
            </div>
            <Button variant="outline" className="rounded-xl font-bold shrink-0" onClick={handlePreview} disabled={previewing}>
              {previewing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Eye className="h-4 w-4 mr-2" />}
              Preview next run
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-6 space-y-5">
          {/* Master switch */}
          <div className={cn('flex items-center justify-between gap-4 rounded-2xl border p-4', draft.paused ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50')}>
            <div className="flex items-start gap-3">
              <PauseCircle className={cn('h-5 w-5 mt-0.5 shrink-0', draft.paused ? 'text-amber-600' : 'text-slate-400')} />
              <div>
                <p className="font-bold text-slate-900 text-sm">Pause all automated notifications</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {draft.paused
                    ? 'Paused — nothing on this page will be sent until you turn this off.'
                    : 'Use during data migrations or testing. Status-change and meeting-scheduled emails sent by staff are not affected.'}
                </p>
              </div>
            </div>
            <Toggle checked={draft.paused} onChange={(v) => setDraft(d => ({ ...d, paused: v }))} label="Pause all automated notifications" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Sending hours */}
            <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <CalendarClock className="h-5 w-5 mt-0.5 text-slate-400 shrink-0" />
                <div>
                  <p className="font-bold text-slate-900 text-sm">Sending hours (India time)</p>
                  <p className="text-xs text-slate-500 mt-0.5">Scheduled reminders and nudges wait for this window. Meeting reminders and instant alerts always go out.</p>
                </div>
              </div>
              <div className="flex items-center gap-2 pl-8">
                <select
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm font-semibold"
                  value={draft.quietHours.start}
                  onChange={(e) => setDraft(d => ({ ...d, quietHours: { ...d.quietHours, start: Number(e.target.value) } }))}
                  aria-label="Sending hours start"
                >
                  {HOURS.slice(0, 24).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
                <span className="text-xs font-bold text-slate-400">to</span>
                <select
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm font-semibold"
                  value={draft.quietHours.end}
                  onChange={(e) => setDraft(d => ({ ...d, quietHours: { ...d.quietHours, end: Number(e.target.value) } }))}
                  aria-label="Sending hours end"
                >
                  {HOURS.slice(1).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </div>
            </div>

            {/* Scheduler health */}
            <div className={cn('rounded-2xl border p-4', staleScheduler ? 'border-rose-200 bg-rose-50/50' : 'border-slate-200')}>
              <div className="flex items-start gap-3">
                {staleScheduler ? (
                  <TriangleAlert className="h-5 w-5 mt-0.5 text-rose-500 shrink-0" />
                ) : status?.lastRunSuccess ? (
                  <CheckCircle2 className="h-5 w-5 mt-0.5 text-emerald-500 shrink-0" />
                ) : (
                  <XCircle className="h-5 w-5 mt-0.5 text-rose-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 text-sm">Scheduler</p>
                  {status?.lastRunAt ? (
                    <p className="text-xs text-slate-600 mt-0.5">
                      Last ran {formatDistanceToNow(status.lastRunAt, { addSuffix: true })} ({format(status.lastRunAt, 'dd MMM, hh:mm a')})
                      {status.lastRunPaused ? ' · paused' : ` · ${status.lastRunCount ?? 0} sent`}
                      {status.lastRunSuccess === false ? ' · had errors' : ''}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-600 mt-0.5">Has never run.</p>
                  )}
                  {staleScheduler && (
                    <p className="text-xs text-rose-600 font-semibold mt-1">
                      Scheduled reminders only go out when the hourly scheduler calls <code className="font-mono">/api/cron/notifications</code>. Instant alerts still work.
                    </p>
                  )}
                  {status?.lastRunErrors && Object.keys(status.lastRunErrors).length > 0 && (
                    <p className="text-[11px] text-rose-600 mt-1 break-words">
                      {Object.entries(status.lastRunErrors).map(([job, err]) => `${job}: ${err}`).join(' · ')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Preview result */}
          {preview && (
            <div className="rounded-2xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                <p className="text-sm font-bold text-slate-900">
                  If the scheduler ran now: {preview.paused ? 'nothing (paused)' : `${preview.count} notification${preview.count === 1 ? '' : 's'}`}
                  {!preview.paused && !preview.withinSendingHours && (
                    <span className="ml-2 text-xs font-semibold text-slate-500">(outside sending hours — only meeting reminders would go out)</span>
                  )}
                </p>
                <Button variant="ghost" size="sm" className="rounded-lg text-xs" onClick={() => setPreview(null)}>Close</Button>
              </div>
              {preview.log.length === 0 ? (
                <p className="px-4 py-6 text-sm text-slate-500 text-center">Nothing is due right now.</p>
              ) : (
                <ul className="max-h-72 overflow-y-auto divide-y">
                  {preview.log.map((item, i) => (
                    <li key={i} className="px-4 py-2.5 text-xs">
                      <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-black uppercase tracking-wider text-[9px] text-slate-500">{item.job}</span>
                      <span className="font-semibold text-slate-800">{item.action}</span>
                      <span className="block text-slate-400 mt-0.5 break-all">{item.to.length ? `→ ${item.to.join(', ')}` : '→ in-app only'}</span>
                    </li>
                  ))}
                </ul>
              )}
              {Object.keys(preview.errors || {}).length > 0 && (
                <p className="px-4 py-2 text-xs text-rose-600 border-t">Errors: {Object.entries(preview.errors).map(([j, e]) => `${j}: ${e}`).join(' · ')}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Per-notification controls */}
      {NOTIFICATION_GROUPS.map(group => {
        const defs = NOTIFICATION_DEFS.filter(d => d.group === group.id);
        return (
          <Card key={group.id} className={cn('border-none shadow-sm ring-1 ring-slate-200 overflow-hidden', draft.paused && 'opacity-60')}>
            <CardHeader className="border-b pb-4">
              <CardTitle className="text-base">{group.label}</CardTitle>
              <CardDescription>{group.description}</CardDescription>
            </CardHeader>
            <CardContent className="p-0 divide-y">
              {defs.map(def => (
                <NotificationRow
                  key={def.key}
                  def={def}
                  rule={draft.rules[def.key]}
                  onRule={(patch) => updateRule(def.key, patch)}
                  onParam={(param, value) => updateParam(def.key, param, value)}
                />
              ))}
            </CardContent>
          </Card>
        );
      })}

      {/* Sticky save bar */}
      <div className={cn(
        'sticky bottom-4 z-20 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl border bg-white/95 backdrop-blur p-3 shadow-lg transition-all',
        dirty ? 'border-primary/30' : 'border-slate-200',
      )}>
        <p className="text-xs font-semibold text-slate-500 px-1">
          {dirty ? 'You have unsaved changes.' : 'All changes saved.'}
        </p>
        <div className="flex gap-2 justify-end">
          <Button
            variant="ghost"
            className="rounded-xl text-xs"
            onClick={() => setDraft(d => ({ ...resolveNotificationSettings(null), updatedAt: d.updatedAt, updatedBy: d.updatedBy }))}
            disabled={saving}
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Reset to defaults
          </Button>
          <Button variant="outline" className="rounded-xl text-xs" onClick={() => setDraft(saved)} disabled={!dirty || saving}>
            Discard
          </Button>
          <Button className="rounded-xl font-bold" onClick={handleSave} disabled={!dirty || saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}

function NotificationRow({
  def,
  rule,
  onRule,
  onParam,
}: {
  def: NotificationDef;
  rule: NotificationRule;
  onRule: (patch: Partial<NotificationRule>) => void;
  onParam: (param: string, value: number | boolean) => void;
}) {
  const off = !rule.enabled;
  const noChannel = rule.enabled && !rule.email && !rule.inApp;

  return (
    <div className={cn('p-5 space-y-3 transition-colors', off && 'bg-slate-50/60')}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn('font-bold text-sm', off ? 'text-slate-400' : 'text-slate-900')}>{def.label}</p>
            <Badge variant="outline" className="rounded-full text-[9px] font-black uppercase tracking-wider gap-1 border-slate-200 text-slate-500">
              {def.trigger === 'event' ? <><Zap className="h-2.5 w-2.5" /> Instant</> : <><CalendarClock className="h-2.5 w-2.5" /> Scheduled</>}
            </Badge>
          </div>
          <p className="text-xs text-slate-500 mt-1">{def.description}</p>
          <p className="text-[11px] text-slate-400 mt-1"><span className="font-bold">Sent to:</span> {def.audience}</p>
        </div>
        <Toggle checked={rule.enabled} onChange={(v) => onRule({ enabled: v })} label={`Enable ${def.label}`} />
      </div>

      {!off && (
        <div className="space-y-3 pl-0 sm:pl-1">
          <div className="flex flex-wrap items-center gap-2">
            <ChannelChip on={rule.email} onChange={(v) => onRule({ email: v })} icon={Mail} label="Email" />
            <ChannelChip on={rule.inApp} onChange={(v) => onRule({ inApp: v })} icon={Smartphone} label="In-app" />
            {noChannel && <span className="text-[11px] font-semibold text-amber-600">No channel selected — nothing will be sent.</span>}
          </div>

          {def.params.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {def.params.map(p => (
                <ParamField key={p.key} param={p} value={rule.params[p.key]} onChange={(v) => onParam(p.key, v)} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ParamField({ param, value, onChange }: { param: ParamDef; value: number | boolean; onChange: (v: number | boolean) => void }) {
  if (param.type === 'boolean') {
    return (
      <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 cursor-pointer">
        <input type="checkbox" className="h-4 w-4 accent-[#d40924]" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span className="text-xs font-semibold text-slate-700">{param.label}</span>
      </label>
    );
  }
  const num = Number(value);
  const outOfRange = num < param.min || num > param.max;
  return (
    <label className="block rounded-xl border border-slate-200 bg-white px-3 py-2">
      <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400">{param.label}</span>
      <span className="flex items-center gap-2 mt-1">
        <input
          type="number"
          min={param.min}
          max={param.max}
          value={Number.isNaN(num) ? '' : num}
          onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
          className={cn('w-20 h-8 rounded-lg border px-2 text-sm font-bold', outOfRange ? 'border-rose-300 text-rose-600' : 'border-slate-200')}
        />
        <span className="text-xs font-semibold text-slate-500">{param.unit}</span>
      </span>
      {outOfRange && <span className="block text-[10px] text-rose-600 mt-1">Allowed: {param.min}–{param.max}. It will be adjusted on save.</span>}
    </label>
  );
}
