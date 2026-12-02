/**
 * Automated notification settings — managed by super admins in
 * Settings → Notifications, stored at Firestore `settings/notifications`.
 *
 * Shared by the settings page (browser) and the notification service (server),
 * so it must not import anything server-only.
 */

export type NotificationKey =
  | 'revision_submitted'
  | 'evaluations_complete'
  | 'evaluation_pending'
  | 'meeting_reminders'
  | 'meeting_rescheduled'
  | 'mentor_changed'
  | 'mentee_activity'
  | 'monthly_reports'
  | 'nudge_revision'
  | 'nudge_phase2_deck'
  | 'nudge_no_application'
  | 'nudge_inactive_founder';

export type ParamDef =
  | { key: string; label: string; type: 'number'; default: number; min: number; max: number; unit: string; help?: string }
  | { key: string; label: string; type: 'boolean'; default: boolean; help?: string };

export interface NotificationDef {
  key: NotificationKey;
  group: 'applications' | 'meetings' | 'incubation' | 'engagement';
  label: string;
  description: string;
  audience: string;
  /** "event" = sent immediately after an action; "scheduled" = sent by the hourly job. */
  trigger: 'event' | 'scheduled';
  params: ParamDef[];
}

export const NOTIFICATION_GROUPS: { id: NotificationDef['group']; label: string; description: string }[] = [
  { id: 'applications', label: 'Applications & Evaluations', description: 'Keep the review pipeline moving.' },
  { id: 'meetings', label: 'Meetings', description: 'Pitch sessions and mentor meetings.' },
  { id: 'incubation', label: 'Incubation & Mentoring', description: 'Incubated startups, mentors and progress reports.' },
  { id: 'engagement', label: 'Engagement Nudges', description: 'Gentle reminders when founders go quiet.' },
];

export const NOTIFICATION_DEFS: NotificationDef[] = [
  {
    key: 'revision_submitted',
    group: 'applications',
    label: 'Revision resubmitted',
    description: 'A founder resubmits their application after a revision request.',
    audience: 'All admins · confirmation to the founding team',
    trigger: 'event',
    params: [{ key: 'confirmFounders', label: 'Send confirmation email to founders', type: 'boolean', default: true }],
  },
  {
    key: 'evaluations_complete',
    group: 'applications',
    label: 'Ready for decision',
    description: 'Every evaluator on a Phase 2 or Final Review panel has submitted their score.',
    audience: 'All admins',
    trigger: 'event',
    params: [],
  },
  {
    key: 'evaluation_pending',
    group: 'applications',
    label: 'Pending evaluation reminder',
    description: "An evaluator hasn't scored a startup after the session.",
    audience: 'The evaluator',
    trigger: 'scheduled',
    params: [
      { key: 'firstAfterHours', label: 'First reminder after the meeting', type: 'number', default: 24, min: 2, max: 168, unit: 'hours' },
      { key: 'repeatEveryHours', label: 'Repeat every', type: 'number', default: 48, min: 12, max: 336, unit: 'hours' },
      { key: 'maxReminders', label: 'Maximum reminders', type: 'number', default: 3, min: 1, max: 10, unit: 'times' },
    ],
  },
  {
    key: 'meeting_reminders',
    group: 'meetings',
    label: 'Meeting reminders',
    description: 'Reminders before a scheduled session, with a calendar invite.',
    audience: 'All attendees · founding team',
    trigger: 'scheduled',
    params: [
      { key: 'earlyHours', label: 'First reminder before the meeting', type: 'number', default: 24, min: 4, max: 72, unit: 'hours' },
      { key: 'lateMinutes', label: 'Final reminder before the meeting', type: 'number', default: 60, min: 15, max: 180, unit: 'minutes' },
    ],
  },
  {
    key: 'meeting_rescheduled',
    group: 'meetings',
    label: 'Meeting rescheduled',
    description: 'An admin moves a meeting to a new date, time or venue.',
    audience: 'All attendees · founding team',
    trigger: 'event',
    params: [],
  },
  {
    key: 'mentor_changed',
    group: 'incubation',
    label: 'Mentor assigned / changed',
    description: 'An admin assigns or changes the mentor of a startup.',
    audience: 'New mentor · founding team · previous mentor (in-app)',
    trigger: 'event',
    params: [
      { key: 'emailMentor', label: 'Email the new mentor', type: 'boolean', default: true },
      { key: 'emailFounders', label: 'Email the founding team', type: 'boolean', default: true },
    ],
  },
  {
    key: 'mentee_activity',
    group: 'incubation',
    label: 'Mentee activity',
    description: 'A startup completes a milestone, submits a report, uploads a deck or updates its profile.',
    audience: 'Assigned mentor · programme manager (in-app) · admins',
    trigger: 'event',
    params: [{ key: 'copyAdmins', label: 'Also email all admins', type: 'boolean', default: true }],
  },
  {
    key: 'monthly_reports',
    group: 'incubation',
    label: 'Monthly progress reports',
    description: 'Report window reminders (1st–8th) for incubated startups, Months 1–3.',
    audience: 'Founders · mentor copied when closing · mentor & admins if missed',
    trigger: 'scheduled',
    params: [
      { key: 'closingReminderDay', label: '"Window closing" reminder on day', type: 'number', default: 6, min: 2, max: 8, unit: 'of the month' },
      { key: 'notifyMissed', label: 'Alert mentor & admins when a report is missed', type: 'boolean', default: true },
    ],
  },
  {
    key: 'nudge_revision',
    group: 'engagement',
    label: 'Revision still pending',
    description: "Founders haven't responded to a revision request.",
    audience: 'Founding team',
    trigger: 'scheduled',
    params: [
      { key: 'afterDays', label: 'Remind every', type: 'number', default: 5, min: 1, max: 30, unit: 'days' },
      { key: 'maxReminders', label: 'Maximum reminders', type: 'number', default: 3, min: 1, max: 10, unit: 'times' },
    ],
  },
  {
    key: 'nudge_phase2_deck',
    group: 'engagement',
    label: 'Phase 2 deck missing',
    description: "Selected for Phase 2 but the presentation hasn't been uploaded.",
    audience: 'Founding team',
    trigger: 'scheduled',
    params: [
      { key: 'afterDays', label: 'Remind every', type: 'number', default: 3, min: 1, max: 30, unit: 'days' },
      { key: 'maxReminders', label: 'Maximum reminders', type: 'number', default: 3, min: 1, max: 10, unit: 'times' },
    ],
  },
  {
    key: 'nudge_no_application',
    group: 'engagement',
    label: 'Signed up but never applied',
    description: 'A user registered but has not applied to any programme. Sent once.',
    audience: 'The user',
    trigger: 'scheduled',
    params: [{ key: 'afterDays', label: 'Send after signing up', type: 'number', default: 7, min: 1, max: 60, unit: 'days' }],
  },
  {
    key: 'nudge_inactive_founder',
    group: 'engagement',
    label: 'Incubated founder inactive',
    description: "An incubated founder hasn't logged in for a while.",
    audience: 'The founder',
    trigger: 'scheduled',
    params: [{ key: 'afterDays', label: 'Inactive for', type: 'number', default: 30, min: 7, max: 120, unit: 'days' }],
  },
];

export interface NotificationRule {
  enabled: boolean;
  email: boolean;
  inApp: boolean;
  params: Record<string, number | boolean>;
}

export interface NotificationSettings {
  /** Master switch: when true, no automated notification is sent. */
  paused: boolean;
  /** Non-urgent scheduled emails are only sent between these hours (India time). */
  quietHours: { start: number; end: number };
  rules: Record<NotificationKey, NotificationRule>;
  updatedAt?: number;
  updatedBy?: string;
}

export const SETTINGS_DOC = { collection: 'settings', id: 'notifications' } as const;
export const STATUS_DOC = { collection: 'settings', id: 'notificationsStatus' } as const;

export function defaultRule(def: NotificationDef): NotificationRule {
  return {
    enabled: true,
    email: true,
    inApp: true,
    params: Object.fromEntries(def.params.map(p => [p.key, p.default])),
  };
}

/** Merges stored settings over defaults and clamps every number to its allowed range. */
export function resolveNotificationSettings(raw?: Partial<NotificationSettings> | null): NotificationSettings {
  const rules = {} as Record<NotificationKey, NotificationRule>;
  for (const def of NOTIFICATION_DEFS) {
    const base = defaultRule(def);
    const stored = (raw?.rules as any)?.[def.key] || {};
    const params: Record<string, number | boolean> = { ...base.params };
    for (const p of def.params) {
      const v = stored.params?.[p.key];
      if (p.type === 'number' && typeof v === 'number' && !Number.isNaN(v)) params[p.key] = Math.min(p.max, Math.max(p.min, Math.round(v)));
      if (p.type === 'boolean' && typeof v === 'boolean') params[p.key] = v;
    }
    rules[def.key] = {
      enabled: typeof stored.enabled === 'boolean' ? stored.enabled : base.enabled,
      email: typeof stored.email === 'boolean' ? stored.email : base.email,
      inApp: typeof stored.inApp === 'boolean' ? stored.inApp : base.inApp,
      params,
    };
  }
  const start = Number(raw?.quietHours?.start);
  const end = Number(raw?.quietHours?.end);
  return {
    paused: raw?.paused === true,
    quietHours: {
      start: Number.isInteger(start) && start >= 0 && start <= 23 ? start : 9,
      end: Number.isInteger(end) && end >= 1 && end <= 24 ? end : 20,
    },
    rules,
    updatedAt: raw?.updatedAt,
    updatedBy: raw?.updatedBy,
  };
}

/** Effective on/off for a channel, taking the master switch and the rule into account. */
export function channelOn(settings: NotificationSettings, key: NotificationKey, channel: 'email' | 'inApp') {
  const rule = settings.rules[key];
  return !settings.paused && rule.enabled && rule[channel];
}

export function ruleOn(settings: NotificationSettings, key: NotificationKey) {
  const rule = settings.rules[key];
  return !settings.paused && rule.enabled && (rule.email || rule.inApp);
}

export function numParam(settings: NotificationSettings, key: NotificationKey, param: string): number {
  return Number(settings.rules[key].params[param]);
}

export function boolParam(settings: NotificationSettings, key: NotificationKey, param: string): boolean {
  return settings.rules[key].params[param] === true;
}
