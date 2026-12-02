/**
 * Server-side notification service (Firebase Admin SDK + Gmail SMTP).
 *
 * Used by:
 *  - /api/notify                  → event notifications triggered by user actions
 *  - /api/cron/notifications      → scheduled reminders and nudges
 *
 * Everything here runs with admin privileges, so it can look up admins,
 * mentors and team members and write in-app notifications for anyone —
 * things the browser is not allowed to do under the Firestore rules.
 */
import { adminDb } from '@/lib/firebase-admin';
import { sendEmail } from '@/lib/email-service';
import { escapeHtml, getEmailHtmlTemplate } from '@/lib/email-templates';
import type { CalendarEventPayload } from '@/lib/ics-generator';
import {
  SETTINGS_DOC,
  boolParam,
  channelOn,
  resolveNotificationSettings,
  ruleOn,
  type NotificationSettings,
} from '@/lib/notification-settings';

/* ------------------------------------------------------------------ */
/* Settings (Settings → Notifications, managed by super admins)        */
/* ------------------------------------------------------------------ */

let settingsCache: { at: number; value: NotificationSettings } | null = null;

/** Current notification settings, cached for 30 seconds per server instance. */
export async function getNotificationSettings(fresh = false): Promise<NotificationSettings> {
  if (!fresh && settingsCache && Date.now() - settingsCache.at < 30_000) return settingsCache.value;
  let raw: any = null;
  try {
    const snap = await adminDb().collection(SETTINGS_DOC.collection).doc(SETTINGS_DOC.id).get();
    raw = snap.exists ? snap.data() : null;
  } catch (error) {
    console.warn('[notifications] Could not load settings, using defaults:', error);
  }
  const value = resolveNotificationSettings(raw);
  settingsCache = { at: Date.now(), value };
  return value;
}

export const APP_URL = (
  process.env.APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'https://portal.pierc.org'
).replace(/\/$/, '');

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
const TIME_ZONE = 'Asia/Kolkata';
const ORGANIZER = 'Parul Innovation & Entrepreneurship Research Centre (PIERC)';

export type Doc = Record<string, any> & { id: string };
export type PhaseKey = 'Phase_1' | 'Phase_2' | 'Final_Review';

/* ------------------------------------------------------------------ */
/* Data helpers                                                        */
/* ------------------------------------------------------------------ */

export async function getApplication(id: string): Promise<Doc | null> {
  const snap = await adminDb().collection('applications').doc(id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as Doc) : null;
}

export async function getMeeting(id: string): Promise<Doc | null> {
  const snap = await adminDb().collection('meetings').doc(id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as Doc) : null;
}

export async function getUsers(uids: string[]): Promise<Record<string, Doc>> {
  const unique = Array.from(new Set(uids.filter(Boolean)));
  if (unique.length === 0) return {};
  const db = adminDb();
  const snaps = await db.getAll(...unique.map(uid => db.collection('users').doc(uid)));
  const map: Record<string, Doc> = {};
  snaps.forEach(s => {
    if (s.exists) map[s.id] = { id: s.id, uid: s.id, ...s.data() } as Doc;
  });
  return map;
}

export async function getAdmins(): Promise<Doc[]> {
  const snap = await adminDb().collection('users').where('role', 'in', ['admin', 'super_admin']).get();
  return snap.docs.map(d => ({ id: d.id, uid: d.id, ...d.data() } as Doc));
}

export function startupNameOf(app: Doc): string {
  return app.data?.startupName || app.data?.startupTitle || app.programmeTitle || 'Startup';
}

/** Founder + team member emails for an application. */
export function founderEmails(app: Doc): string[] {
  return uniqueEmails([app.userEmail, ...((app.data?.teamMembers || []) as any[]).map(m => m?.email)]);
}

export function uniqueEmails(list: (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const e = (raw || '').trim();
    if (!e || !e.includes('@')) continue;
    const key = e.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/** Respects the user's notification settings; missing settings mean "yes". */
export function wantsEmail(user: Doc | undefined, category: 'applications' | 'meetings' | 'messages' | 'marketing') {
  return user?.notifications?.[category] !== false;
}

export function isEvaluatorRole(role?: string) {
  return role === 'admin' || role === 'super_admin' || role === 'mentor';
}

/** Timestamp of the most recent timeline entry with this status. */
export function lastTimelineAt(app: Doc, status: string): number | undefined {
  const entries = ((app.timeline || []) as any[]).filter(t => t?.status === status && t?.timestamp);
  return entries.length ? Math.max(...entries.map(t => Number(t.timestamp))) : undefined;
}

/* ------------------------------------------------------------------ */
/* Meetings                                                            */
/* ------------------------------------------------------------------ */

export function meetingPhaseKey(meeting: Doc): PhaseKey {
  const t = String(meeting.title || '').toLowerCase();
  if (t.includes('phase 1')) return 'Phase_1';
  if (t.includes('phase 2')) return 'Phase_2';
  return 'Final_Review';
}

export function evaluationDocId(appId: string, uid: string, phaseKey: PhaseKey) {
  return `${appId}_${uid}_${phaseKey}`;
}

/**
 * Evaluators on a meeting and which of them have submitted.
 * Mirrors the meetings page: evaluators are attendees with an admin/mentor role.
 */
export async function getMeetingEvaluatorStatus(meeting: Doc, users?: Record<string, Doc>) {
  const phaseKey = meetingPhaseKey(meeting);
  const attendees: string[] = meeting.attendees || [];
  const usersMap = users || (await getUsers(attendees));
  const evaluatorIds = attendees.filter(uid => isEvaluatorRole(usersMap[uid]?.role));
  if (evaluatorIds.length === 0) return { phaseKey, evaluatorIds, completed: [] as string[], pending: [] as string[] };

  const db = adminDb();
  const snaps = await db.getAll(
    ...evaluatorIds.map(uid => db.collection('evaluations').doc(evaluationDocId(meeting.applicationId, uid, phaseKey)))
  );
  const done = new Set(snaps.filter(s => s.exists).map(s => s.data()?.evaluatorId as string));
  return {
    phaseKey,
    evaluatorIds,
    completed: evaluatorIds.filter(uid => done.has(uid)),
    pending: evaluatorIds.filter(uid => !done.has(uid)),
  };
}

export function formatIST(ts: number, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, ...opts }).format(new Date(ts));
}
export const meetingDate = (ts: number) => formatIST(ts, { day: '2-digit', month: 'long', year: 'numeric' });
export const meetingTime = (ts: number) => formatIST(ts, { hour: '2-digit', minute: '2-digit', hour12: true });

/** Calendar date parts in India time. */
export function istParts(ts: number) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date(ts));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

export function meetingCalendarEvent(
  meeting: Doc,
  startupName: string,
  opts: { sequence?: number; status?: 'CONFIRMED' | 'CANCELLED' } = {},
): CalendarEventPayload {
  const isOnline = meeting.mode === 'Online' && meeting.link;
  const location = isOnline ? meeting.link : meeting.location || meeting.mode;
  return {
    title: meeting.title || `PIERC Session: ${startupName}`,
    description: `PIERC Session\nStartup: ${startupName}\nMode: ${meeting.mode} (${meeting.location || 'Online'})${meeting.link ? `\nJoin Link: ${meeting.link}` : ''}\n\nView details: ${APP_URL}/dashboard/meetings`,
    location,
    startTime: meeting.startTime,
    endTime: meeting.endTime || meeting.startTime + HOUR,
    url: meeting.link || `${APP_URL}/dashboard/meetings`,
    status: opts.status || 'CONFIRMED',
    method: opts.status === 'CANCELLED' ? 'CANCEL' : 'REQUEST',
    organizerName: ORGANIZER,
    uid: `meeting-${meeting.id}@pierc.org`,
    sequence: opts.sequence,
    filename: `meeting-${startupName.toLowerCase().replace(/[^a-z0-9]/g, '-')}.ics`,
  };
}

/** Everyone who should hear about a meeting: attendees with accounts + the founding team. */
export async function getMeetingAudience(meeting: Doc, app: Doc | null, category: 'meetings' | 'applications' = 'meetings') {
  const attendees: string[] = meeting.attendees || [];
  const users = await getUsers(attendees);
  const attendeeEmails = attendees.filter(uid => wantsEmail(users[uid], category)).map(uid => users[uid]?.email);
  // Team members without accounts can't opt out; the founder's own preference is respected above.
  const teamEmails = app ? founderEmails(app).filter(e => {
    const owner = app.userId ? users[app.userId] : undefined;
    return !(owner && owner.email?.toLowerCase() === e.toLowerCase() && !wantsEmail(owner, category));
  }) : [];
  return { users, uids: attendees, emails: uniqueEmails([...attendeeEmails, ...teamEmails]) };
}

/* ------------------------------------------------------------------ */
/* Delivery                                                            */
/* ------------------------------------------------------------------ */

export interface InAppNotice {
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning' | 'error';
  link?: string;
}

export async function notifyInApp(uids: (string | undefined)[], notice: InAppNotice) {
  const unique = Array.from(new Set(uids.filter(Boolean) as string[]));
  if (unique.length === 0) return;
  const db = adminDb();
  const batch = db.batch();
  const now = Date.now();
  unique.forEach(uid => {
    batch.set(db.collection('notifications').doc(uid).collection('items').doc(), {
      userId: uid,
      title: notice.title,
      message: notice.message,
      type: notice.type || 'info',
      read: false,
      timestamp: now,
      link: notice.link || '/dashboard',
    });
  });
  await batch.commit();
}

export async function deliverEmail(
  to: string[],
  subject: string,
  html: string,
  extra: { calendarEvent?: CalendarEventPayload } = {},
) {
  const recipients = uniqueEmails(to);
  if (recipients.length === 0) return { success: false, error: 'No recipients' };
  const result = await sendEmail({ to: recipients, subject, html, calendarEvent: extra.calendarEvent });
  if (!result.success) console.error(`[notifications] Email failed: "${subject}" →`, result.error);
  return result;
}

/* ------------------------------------------------------------------ */
/* Email body builder                                                  */
/* ------------------------------------------------------------------ */

export interface SimpleEmail {
  title: string;
  greeting?: string;
  /** Plain-text paragraphs (escaped). Wrap words in **double asterisks** for bold. */
  paragraphs: string[];
  details?: [label: string, value: string | undefined][];
  alert?: { type: 'success' | 'warning' | 'danger' | 'info'; title?: string; text: string };
  ctaText?: string;
  ctaLink?: string;
}

const bold = (text: string) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

export function buildEmail(e: SimpleEmail): string {
  const rows = (e.details || [])
    .filter(([, v]) => v)
    .map(([label, value]) => `
      <tr>
        <td style="padding: 6px 12px 6px 0; color: #64748b; font-size: 13px; white-space: nowrap; vertical-align: top;">${escapeHtml(label)}</td>
        <td style="padding: 6px 0; color: #0f172a; font-size: 13px; font-weight: 600;">${escapeHtml(String(value))}</td>
      </tr>`)
    .join('');

  const bodyHtml = `
    ${e.greeting ? `<p style="margin-top: 0; margin-bottom: 16px;">${escapeHtml(e.greeting)}</p>` : ''}
    ${e.paragraphs.map(p => `<p style="margin: 0 0 14px 0; line-height: 1.6;">${bold(p)}</p>`).join('')}
    ${rows ? `<table border="0" cellpadding="0" cellspacing="0" style="margin: 8px 0 18px 0; width: 100%; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 16px;">${rows}</table>` : ''}
  `;

  return getEmailHtmlTemplate({
    headerTitle: e.title,
    bodyHtml,
    alertType: e.alert?.type,
    alertTitle: e.alert?.title,
    alertContent: e.alert ? bold(e.alert.text).replace(/\n/g, '<br/>') : undefined,
    ctaText: e.ctaText,
    ctaLink: e.ctaLink,
  });
}

/* ------------------------------------------------------------------ */
/* Event notifications (called from /api/notify)                       */
/* ------------------------------------------------------------------ */

/** 1. Founder resubmitted after a revision request → all admins. */
export async function notifyRevisionSubmitted(app: Doc, actorName: string) {
  const settings = await getNotificationSettings();
  if (!ruleOn(settings, 'revision_submitted')) return;
  const sendEmail = channelOn(settings, 'revision_submitted', 'email');

  const startup = startupNameOf(app);
  const link = `/dashboard/applications/${app.id}`;
  const admins = await getAdmins();

  if (channelOn(settings, 'revision_submitted', 'inApp')) {
    await notifyInApp(admins.map(a => a.uid), {
      title: 'Revision Resubmitted',
      message: `${startup} has resubmitted their application after your revision request.`,
      type: 'info',
      link,
    });
  }
  if (!sendEmail) return;

  const changed: string[] = app.revisedFields || [];
  await deliverEmail(
    admins.filter(a => wantsEmail(a, 'applications')).map(a => a.email),
    `🔁 Revision Resubmitted: ${startup}`,
    buildEmail({
      title: 'Revision Resubmitted',
      greeting: 'Hello,',
      paragraphs: [
        `**${startup}** has resubmitted their application for **${app.programmeTitle}** after a revision request, and it is back in the review queue.`,
        changed.length ? `Fields changed: ${changed.join(', ')}.` : 'Please review the updated application.',
      ],
      details: [
        ['Startup', startup],
        ['Founder', app.userName],
        ['Submitted by', actorName],
        ['Original remarks', app.revisionRemarks],
      ],
      ctaText: 'Review Application',
      ctaLink: `${APP_URL}${link}`,
    }),
  );

  // Confirmation to the founding team
  if (!boolParam(settings, 'revision_submitted', 'confirmFounders')) return;
  await deliverEmail(
    founderEmails(app),
    `✅ Revision received: ${startup}`,
    buildEmail({
      title: 'Revision Received',
      greeting: 'Dear Founders,',
      paragraphs: [
        `We have received your revised application for **${startup}**. It is back with the PIERC team for review and you will be notified as soon as there is an update.`,
      ],
      ctaText: 'View Application',
      ctaLink: `${APP_URL}${link}`,
    }),
  );
}

/**
 * Evaluator submitted a score → tell the meeting scheduler, and if every
 * evaluator on that phase is now done, tell all admins it's ready for a decision.
 */
export async function notifyEvaluationSubmitted(app: Doc, evaluatorUid: string, phaseKey: PhaseKey) {
  const startup = startupNameOf(app);
  const link = `/dashboard/applications/${app.id}`;
  const db = adminDb();

  const meetingsSnap = await db.collection('meetings').where('applicationId', '==', app.id).get();
  const meetings = meetingsSnap.docs
    .map(d => ({ id: d.id, ...d.data() } as Doc))
    .filter(m => meetingPhaseKey(m) === phaseKey && !['Cancelled', 'Absent'].includes(m.status))
    .sort((a, b) => (b.startTime || 0) - (a.startTime || 0));
  const meeting = meetings[0];

  const evaluator = (await getUsers([evaluatorUid]))[evaluatorUid];
  const phaseLabel = phaseKey.replace('_', ' ');
  const schedulerId: string | undefined = meeting?.attendees?.[0];
  if (schedulerId && schedulerId !== evaluatorUid) {
    await notifyInApp([schedulerId], {
      title: 'New Evaluation Recorded',
      message: `${evaluator?.displayName || 'An evaluator'} submitted the ${phaseLabel} review for ${startup}.`,
      type: 'success',
      link,
    });
  }

  if (!meeting || phaseKey === 'Phase_1') return;
  const settings = await getNotificationSettings();
  if (!ruleOn(settings, 'evaluations_complete')) return;

  const status = await getMeetingEvaluatorStatus(meeting);
  if (status.evaluatorIds.length === 0 || status.pending.length > 0) return;

  // Only announce once per phase
  const flagKey = `evaluationsComplete_${phaseKey}`;
  if (app.automatedNotices?.[flagKey]) return;
  await db.collection('applications').doc(app.id).set(
    { automatedNotices: { [flagKey]: Date.now() } },
    { merge: true },
  );

  const scores = (
    await db.getAll(...status.completed.map(uid => db.collection('evaluations').doc(evaluationDocId(app.id, uid, phaseKey))))
  ).map(s => s.data()).filter(Boolean) as any[];
  const marks = scores.map(s => Number(s.marks)).filter(n => !Number.isNaN(n));
  const avg = marks.length ? (marks.reduce((a, b) => a + b, 0) / marks.length).toFixed(1) : undefined;
  const recommendations = scores.map(s => s.recommendation).filter(Boolean);
  const tally = Array.from(new Set(recommendations)).map(r => `${r}: ${recommendations.filter(x => x === r).length}`).join(' · ');

  const admins = await getAdmins();
  if (channelOn(settings, 'evaluations_complete', 'inApp')) {
    await notifyInApp(admins.map(a => a.uid), {
      title: `Ready for ${phaseLabel} decision`,
      message: `All ${status.completed.length} evaluators have scored ${startup}.${avg ? ` Average score: ${avg}/100.` : ''}`,
      type: 'success',
      link,
    });
  }
  if (!channelOn(settings, 'evaluations_complete', 'email')) return;
  await deliverEmail(
    admins.filter(a => wantsEmail(a, 'applications')).map(a => a.email),
    `✅ Ready for decision: ${startup} (${phaseLabel})`,
    buildEmail({
      title: `Ready for ${phaseLabel} Decision`,
      greeting: 'Hello,',
      paragraphs: [
        `All evaluators have submitted their ${phaseLabel} scores for **${startup}**. The application is ready for a selection decision.`,
      ],
      details: [
        ['Startup', startup],
        ['Programme', app.programmeTitle],
        ['Evaluators', String(status.completed.length)],
        ['Average score', avg ? `${avg} / 100` : undefined],
        ['Recommendations', tally || undefined],
      ],
      ctaText: 'Make a Decision',
      ctaLink: `${APP_URL}${link}`,
    }),
  );
}

export type MenteeActivityKind = 'milestone_completed' | 'milestone_updated' | 'report_submitted' | 'deck_uploaded' | 'profile_updated';

const ACTIVITY_COPY: Record<MenteeActivityKind, { title: string; emoji: string }> = {
  milestone_completed: { title: 'Milestone Completed', emoji: '🏁' },
  milestone_updated: { title: 'Milestone Updated', emoji: '📍' },
  report_submitted: { title: 'Monthly Report Submitted', emoji: '📝' },
  deck_uploaded: { title: 'Pitch Deck Uploaded', emoji: '📊' },
  profile_updated: { title: 'Startup Profile Updated', emoji: '🏢' },
};

/** 10. Mentee activity → assigned mentor (in-app + email) and admins (email). */
export async function notifyMenteeActivity(app: Doc, kind: MenteeActivityKind, detail: string, extra: { reportMonth?: string } = {}) {
  const settings = await getNotificationSettings();
  if (!ruleOn(settings, 'mentee_activity')) return;
  const startup = startupNameOf(app);
  const link = `/dashboard/applications/${app.id}`;
  const copy = ACTIVITY_COPY[kind];

  const [admins, mentorMap, programmeSnap] = await Promise.all([
    getAdmins(),
    app.mentorId ? getUsers([app.mentorId]) : Promise.resolve({} as Record<string, Doc>),
    app.programmeId ? adminDb().collection('programmes').doc(app.programmeId).get() : Promise.resolve(null),
  ]);
  const mentor = app.mentorId ? mentorMap[app.mentorId] : undefined;
  const managerId: string | undefined = programmeSnap && programmeSnap.exists ? programmeSnap.data()?.managerId : undefined;

  if (channelOn(settings, 'mentee_activity', 'inApp')) {
    await notifyInApp([app.mentorId, managerId], {
      title: `${copy.title}: ${startup}`,
      message: detail,
      type: kind === 'milestone_completed' ? 'success' : 'info',
      link,
    });
  }
  if (!channelOn(settings, 'mentee_activity', 'email')) return;

  const report = kind === 'report_submitted' && extra.reportMonth ? app.monthlyReports?.[extra.reportMonth] : undefined;
  const html = buildEmail({
    title: copy.title,
    greeting: mentor ? `Dear ${mentor.displayName || 'Mentor'},` : 'Hello,',
    paragraphs: [`There is new activity from your startup **${startup}**:`, detail],
    details: report
      ? [
          ['Report', extra.reportMonth?.replace('month', 'Month ')],
          ['Progress', String(report.progressReport || '').slice(0, 400)],
          ['Market validation', String(report.marketValidationUpdate || '').slice(0, 400)],
        ]
      : [['Startup', startup], ['Founder', app.userName]],
    ctaText: 'View on Portal',
    ctaLink: `${APP_URL}${link}`,
  });

  const recipients = uniqueEmails([
    mentor && wantsEmail(mentor, 'applications') ? mentor.email : undefined,
    ...(boolParam(settings, 'mentee_activity', 'copyAdmins')
      ? admins.filter(a => wantsEmail(a, 'applications')).map(a => a.email)
      : []),
  ]);
  await deliverEmail(recipients, `${copy.emoji} [${copy.title}] ${startup}`, html);
}

/** 3. Meeting moved → all attendees + founding team, with an updated calendar invite. */
export async function notifyMeetingRescheduled(meeting: Doc, previousStartTime: number) {
  const settings = await getNotificationSettings();
  if (!ruleOn(settings, 'meeting_rescheduled')) return;
  const app = meeting.applicationId ? await getApplication(meeting.applicationId) : null;
  const startup = app ? startupNameOf(app) : 'your startup';
  const audience = await getMeetingAudience(meeting, app);

  if (channelOn(settings, 'meeting_rescheduled', 'inApp')) {
    await notifyInApp(audience.uids, {
      title: 'Meeting Rescheduled',
      message: `${meeting.title} has moved to ${meetingDate(meeting.startTime)} at ${meetingTime(meeting.startTime)}.`,
      type: 'warning',
      link: '/dashboard/meetings',
    });
  }
  if (!channelOn(settings, 'meeting_rescheduled', 'email')) return;

  const isOnline = meeting.mode === 'Online';
  await deliverEmail(
    audience.emails,
    `🔄 Meeting Rescheduled: ${meeting.title}`,
    buildEmail({
      title: 'Meeting Rescheduled',
      greeting: 'Hello,',
      paragraphs: [
        `The session **${meeting.title}** has been rescheduled. Please update your calendar — the attached invite replaces the previous one.`,
      ],
      details: [
        ['Previously', `${meetingDate(previousStartTime)}, ${meetingTime(previousStartTime)}`],
        ['New date', meetingDate(meeting.startTime)],
        ['New time', `${meetingTime(meeting.startTime)} (IST)`],
        ['Mode', meeting.mode],
        [isOnline ? 'Join link' : 'Venue', isOnline ? meeting.link : meeting.location],
        ['Reason', meeting.rescheduleReason],
      ],
      ctaText: 'View Meetings',
      ctaLink: `${APP_URL}/dashboard/meetings`,
    }),
    { calendarEvent: meetingCalendarEvent(meeting, startup, { sequence: meeting.rescheduleCount || 1 }) },
  );
}
