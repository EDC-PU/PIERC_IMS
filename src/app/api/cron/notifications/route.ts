import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import {
  APP_URL,
  DAY,
  HOUR,
  buildEmail,
  deliverEmail,
  founderEmails,
  getAdmins,
  getMeetingAudience,
  getMeetingEvaluatorStatus,
  getNotificationSettings,
  getUsers,
  istParts,
  lastTimelineAt,
  meetingCalendarEvent,
  meetingDate,
  meetingTime,
  notifyInApp,
  startupNameOf,
  uniqueEmails,
  wantsEmail,
  type Doc,
} from '@/lib/server/notifications';
import {
  STATUS_DOC,
  boolParam,
  channelOn,
  numParam,
  ruleOn,
  type NotificationKey,
  type NotificationSettings,
} from '@/lib/notification-settings';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Scheduled notifications. Call this every hour from a scheduler:
 *
 *   GET /api/cron/notifications
 *   Authorization: Bearer <CRON_SECRET>
 *
 * Add `?dryRun=1` to see what would be sent without sending anything.
 * Add `?only=meetings,evaluations,reports,inactivity` to run specific jobs.
 * A signed-in super admin may also call it with their Firebase ID token —
 * that always runs as a dry run (used by Settings → Notifications → Preview).
 *
 * What runs, and when, is controlled in Settings → Notifications.
 * Every reminder is recorded on the record it's about, so running the job
 * more often (or twice by accident) never sends duplicates.
 */

type Job = 'meetings' | 'evaluations' | 'reports' | 'inactivity';
const ALL_JOBS: Job[] = ['meetings', 'evaluations', 'reports', 'inactivity'];

interface RunContext {
  now: number;
  dryRun: boolean;
  /** Inside the allowed sending hours (India time); non-urgent emails wait otherwise. */
  daytime: boolean;
  settings: NotificationSettings;
  log: { job: Job; action: string; to: string[] }[];
}

const emailOn = (ctx: RunContext, key: NotificationKey) => channelOn(ctx.settings, key, 'email');
const inAppOn = (ctx: RunContext, key: NotificationKey) => channelOn(ctx.settings, key, 'inApp');

/* -------------------------------------------------------------- */
/* Meeting reminders — early (default 24h) and late (default 1h)   */
/* -------------------------------------------------------------- */
async function meetingReminders(ctx: RunContext) {
  const KEY = 'meeting_reminders';
  if (!ruleOn(ctx.settings, KEY)) return;
  const earlyMs = numParam(ctx.settings, KEY, 'earlyHours') * HOUR;
  const lateMs = numParam(ctx.settings, KEY, 'lateMinutes') * 60 * 1000;
  // The job runs hourly, so allow some slack around the late reminder.
  const lateWindow = lateMs + 15 * 60 * 1000;

  const db = adminDb();
  const snap = await db.collection('meetings')
    .where('startTime', '>', ctx.now)
    .where('startTime', '<=', ctx.now + earlyMs + HOUR)
    .get();

  for (const docSnap of snap.docs) {
    const meeting = { id: docSnap.id, ...docSnap.data() } as Doc;
    if (meeting.status !== 'Scheduled') continue;

    const sent = meeting.remindersSent || {};
    const untilStart = meeting.startTime - ctx.now;
    let which: 'late' | 'early' | null = null;
    if (untilStart <= lateWindow && !sent.h1) which = 'late';
    else if (untilStart > lateWindow && untilStart <= earlyMs && !sent.h24) which = 'early';
    if (!which) continue;

    const app = meeting.applicationId
      ? await db.collection('applications').doc(meeting.applicationId).get().then(s => (s.exists ? ({ id: s.id, ...s.data() } as Doc) : null))
      : null;
    const startup = app ? startupNameOf(app) : 'Startup';
    const audience = await getMeetingAudience(meeting, app);
    const hoursLeft = Math.max(1, Math.round(untilStart / HOUR));
    const when = which === 'late'
      ? `in about ${Math.max(5, Math.round(untilStart / 60000 / 5) * 5)} minutes`
      : hoursLeft >= 20 && hoursLeft <= 28 ? 'tomorrow' : `in about ${hoursLeft} hours`;
    const isOnline = meeting.mode === 'Online';

    ctx.log.push({ job: 'meetings', action: `${which} reminder: ${meeting.title}`, to: emailOn(ctx, KEY) ? audience.emails : [] });
    if (ctx.dryRun) continue;

    if (inAppOn(ctx, KEY)) {
      await notifyInApp(audience.uids, {
        title: which === 'late' ? 'Meeting starting soon' : 'Upcoming meeting',
        message: `${meeting.title} — ${meetingDate(meeting.startTime)} at ${meetingTime(meeting.startTime)}.`,
        type: 'info',
        link: '/dashboard/meetings',
      });
    }
    if (emailOn(ctx, KEY)) {
      await deliverEmail(
        audience.emails,
        `⏰ Reminder: ${meeting.title} ${when === 'tomorrow' ? 'is tomorrow' : `starts ${when}`}`,
        buildEmail({
          title: which === 'late' ? 'Your Session Starts Soon' : 'Session Reminder',
          greeting: 'Hello,',
          paragraphs: [
            `This is a reminder that **${meeting.title}** is scheduled ${when}.`,
            isOnline ? 'Please join a few minutes early using the link below.' : 'Please arrive at the venue a few minutes early.',
          ],
          details: [
            ['Date', meetingDate(meeting.startTime)],
            ['Time', `${meetingTime(meeting.startTime)} (IST)`],
            ['Mode', meeting.mode],
            [isOnline ? 'Join link' : 'Venue', isOnline ? meeting.link : meeting.location],
          ],
          ctaText: isOnline && meeting.link ? 'Join Meeting' : 'View Meeting',
          ctaLink: isOnline && meeting.link ? meeting.link : `${APP_URL}/dashboard/meetings`,
        }),
        { calendarEvent: meetingCalendarEvent(meeting, startup, { sequence: meeting.rescheduleCount || 0 }) },
      );
    }
    // h24 = early reminder, h1 = late reminder
    await docSnap.ref.set(
      { remindersSent: { ...sent, ...(which === 'late' ? { h1: ctx.now, h24: sent.h24 || ctx.now } : { h24: ctx.now }) } },
      { merge: true },
    );
  }
}

/* -------------------------------------------------------------- */
/* Pending evaluation reminders                                     */
/* -------------------------------------------------------------- */
const DECIDED = ['Rejected', 'Incubated', 'Funding Approved', 'Funding Rejected', 'Phase 2 Rejected', 'Phase 1 Rejected'];

async function evaluationReminders(ctx: RunContext) {
  const KEY = 'evaluation_pending';
  if (!ctx.daytime || !ruleOn(ctx.settings, KEY)) return;
  const firstAfter = numParam(ctx.settings, KEY, 'firstAfterHours') * HOUR;
  const repeatEvery = numParam(ctx.settings, KEY, 'repeatEveryHours') * HOUR;
  const maxReminders = numParam(ctx.settings, KEY, 'maxReminders');

  const db = adminDb();
  const snap = await db.collection('meetings')
    .where('startTime', '>=', ctx.now - 14 * DAY)
    .where('startTime', '<=', ctx.now - firstAfter)
    .get();

  for (const docSnap of snap.docs) {
    const meeting = { id: docSnap.id, ...docSnap.data() } as Doc;
    if (['Cancelled', 'Absent'].includes(meeting.status)) continue;

    const appSnap = await db.collection('applications').doc(meeting.applicationId).get();
    if (!appSnap.exists) continue;
    const app = { id: appSnap.id, ...appSnap.data() } as Doc;
    if (DECIDED.some(s => String(app.status).includes(s))) continue;

    const users = await getUsers(meeting.attendees || []);
    const status = await getMeetingEvaluatorStatus(meeting, users);
    if (status.phaseKey === 'Phase_1' || status.pending.length === 0) continue;
    if (status.phaseKey === 'Phase_2' && !['Phase 2 Selected', 'Phase 2 Evaluation'].includes(app.status)) continue;

    const reminders = meeting.evaluationReminders || {};
    const startup = startupNameOf(app);
    const phaseLabel = status.phaseKey.replace('_', ' ');
    const updates: Record<string, any> = {};

    for (const uid of status.pending) {
      const prev = reminders[uid] || { count: 0, lastAt: 0 };
      if (prev.count >= maxReminders || ctx.now - prev.lastAt < repeatEvery) continue;
      const evaluator = users[uid];
      if (!evaluator) continue;

      ctx.log.push({
        job: 'evaluations',
        action: `pending ${phaseLabel} score: ${startup} (${prev.count + 1}/${maxReminders})`,
        to: emailOn(ctx, KEY) && evaluator.email ? [evaluator.email] : [],
      });
      if (ctx.dryRun) continue;

      if (inAppOn(ctx, KEY)) {
        await notifyInApp([uid], {
          title: 'Evaluation pending',
          message: `Please submit your ${phaseLabel} score for ${startup}.`,
          type: 'warning',
          link: '/dashboard/evaluate',
        });
      }
      if (emailOn(ctx, KEY) && evaluator.email) {
        await deliverEmail(
          [evaluator.email],
          `⏳ Pending: your ${phaseLabel} score for ${startup}`,
          buildEmail({
            title: 'Evaluation Pending',
            greeting: `Dear ${evaluator.displayName || 'Evaluator'},`,
            paragraphs: [
              `You were on the ${phaseLabel} panel for **${startup}** on ${meetingDate(meeting.startTime)}, but your score hasn't been submitted yet.`,
              'The selection decision is waiting on your evaluation. It only takes a few minutes.',
            ],
            details: [['Startup', startup], ['Session', meeting.title], ['Founder', app.userName]],
            ctaText: 'Submit Evaluation',
            ctaLink: `${APP_URL}/dashboard/evaluate`,
          }),
        );
      }
      updates[uid] = { count: prev.count + 1, lastAt: ctx.now };
    }

    if (!ctx.dryRun && Object.keys(updates).length) {
      await docSnap.ref.set({ evaluationReminders: updates }, { merge: true });
    }
  }
}

/* -------------------------------------------------------------- */
/* Monthly progress reports — window is the 1st–8th                 */
/* open → closing (cc mentor) → missed (mentor + admins)            */
/* -------------------------------------------------------------- */
async function monthlyReportReminders(ctx: RunContext) {
  const KEY = 'monthly_reports';
  if (!ctx.daytime || !ruleOn(ctx.settings, KEY)) return;
  const closingDay = numParam(ctx.settings, KEY, 'closingReminderDay');
  const notifyMissed = boolParam(ctx.settings, KEY, 'notifyMissed');

  const db = adminDb();
  const snap = await db.collection('applications').where('status', '==', 'Incubated').get();
  if (snap.empty) return;

  const today = istParts(ctx.now);
  let admins: Doc[] | null = null;

  for (const docSnap of snap.docs) {
    const app = { id: docSnap.id, ...docSnap.data() } as Doc;
    const start = lastTimelineAt(app, 'Incubated') || app.incubatedAt;
    if (!start) continue;

    // Report N is due in the Nth month after incubation started (3 reports in total).
    const s = istParts(start);
    const n = (today.year - s.year) * 12 + (today.month - s.month);
    if (n < 1 || n > 3) continue;
    const key = `month${n}`;
    if (app.monthlyReports?.[key]) continue;

    const stage = today.day < closingDay ? 'open' : today.day <= 8 ? 'closing' : 'missed';
    if (stage === 'missed' && !notifyMissed) continue;
    const flag = `report_${key}_${stage}`;
    const notices = app.automatedNotices || {};
    if (notices[flag]) continue;

    const startup = startupNameOf(app);
    const link = `/dashboard/applications/${app.id}`;
    const mentor = app.mentorId ? (await getUsers([app.mentorId]))[app.mentorId] : undefined;
    const label = `Month ${n}`;

    let cc: string[] = [];
    if (stage === 'closing' && mentor?.email) cc = [mentor.email];
    if (stage === 'missed') {
      admins = admins || (await getAdmins());
      cc = uniqueEmails([mentor?.email, ...admins.filter(a => wantsEmail(a, 'applications')).map(a => a.email)]);
    }
    const to = uniqueEmails([...founderEmails(app), ...cc]);

    ctx.log.push({ job: 'reports', action: `${label} report ${stage}: ${startup}`, to: emailOn(ctx, KEY) ? to : [] });
    if (ctx.dryRun) continue;

    const copy = {
      open: {
        subject: `📝 ${label} progress report is due: ${startup}`,
        title: 'Monthly Report Window Open',
        text: `The submission window for your **${label}** progress report is now open. Please submit it on the portal by the **8th** of this month.`,
      },
      closing: {
        subject: `⚠️ ${label} report closes on the 8th: ${startup}`,
        title: 'Report Window Closing Soon',
        text: `Your **${label}** progress report for **${startup}** hasn't been submitted yet. The window closes on the **8th** — please submit it before then.${mentor ? ` Your mentor ${mentor.displayName} has been copied.` : ''}`,
      },
      missed: {
        subject: `❗ ${label} report missed: ${startup}`,
        title: 'Monthly Report Missed',
        text: `The **${label}** progress report for **${startup}** was not submitted during this month's window (1st–8th). Please contact the PIERC team to arrange a late submission.`,
      },
    }[stage];

    if (inAppOn(ctx, KEY)) {
      await notifyInApp([app.userId, ...(stage !== 'open' ? [app.mentorId] : [])], {
        title: copy.title,
        message: `${label} progress report for ${startup}${stage === 'missed' ? ' was missed.' : ' is due by the 8th.'}`,
        type: stage === 'open' ? 'info' : 'warning',
        link,
      });
    }
    if (emailOn(ctx, KEY)) {
      await deliverEmail(to, copy.subject, buildEmail({
        title: copy.title,
        greeting: 'Dear Founders,',
        paragraphs: [copy.text, 'The report covers your progress over the past month and any market validation updates.'],
        details: [['Startup', startup], ['Report', label], ['Window', '1st – 8th of the month'], ['Mentor', mentor?.displayName]],
        ctaText: 'Submit Report',
        ctaLink: `${APP_URL}${link}`,
      }));
    }
    await docSnap.ref.set({ automatedNotices: { [flag]: ctx.now } }, { merge: true });
  }
}

/* -------------------------------------------------------------- */
/* Engagement nudges                                                */
/* -------------------------------------------------------------- */
async function inactivityNudges(ctx: RunContext) {
  if (!ctx.daytime) return;
  const db = adminDb();

  // (a) Revision requested but not resubmitted
  // (b) Selected for Phase 2 but no Phase 2 deck
  const wantRevision = ruleOn(ctx.settings, 'nudge_revision');
  const wantDeck = ruleOn(ctx.settings, 'nudge_phase2_deck');
  const statuses = [...(wantRevision ? ['Revision Needed'] : []), ...(wantDeck ? ['Phase 2 Selected'] : [])];
  if (statuses.length) {
    const stuck = await db.collection('applications').where('status', 'in', statuses).get();
    for (const docSnap of stuck.docs) {
      const app = { id: docSnap.id, ...docSnap.data() } as Doc;
      const isRevision = app.status === 'Revision Needed';
      if (!isRevision && app.documents?.phase2PPT) continue;

      const KEY: NotificationKey = isRevision ? 'nudge_revision' : 'nudge_phase2_deck';
      const flagKey = isRevision ? 'nudge_revision' : 'nudge_phase2Deck';
      const gap = numParam(ctx.settings, KEY, 'afterDays') * DAY;
      const maxReminders = numParam(ctx.settings, KEY, 'maxReminders');
      const since = lastTimelineAt(app, app.status) || app.updatedAt;
      if (!since || ctx.now - since < gap) continue;
      const prev = app.automatedNotices?.[flagKey] || { count: 0, lastAt: 0 };
      if (prev.count >= maxReminders || ctx.now - prev.lastAt < gap) continue;

      const owner = (await getUsers([app.userId]))[app.userId];
      if (owner && !wantsEmail(owner, 'applications')) continue;
      const startup = startupNameOf(app);
      const link = `/dashboard/applications/${app.id}`;
      const days = Math.floor((ctx.now - since) / DAY);
      const to = founderEmails(app);

      ctx.log.push({ job: 'inactivity', action: `${isRevision ? 'revision pending' : 'phase 2 deck missing'} (${days}d): ${startup}`, to: emailOn(ctx, KEY) ? to : [] });
      if (ctx.dryRun) continue;

      if (inAppOn(ctx, KEY)) {
        await notifyInApp([app.userId], {
          title: isRevision ? 'Revision still pending' : 'Phase 2 deck needed',
          message: isRevision
            ? `Your application for ${startup} is waiting on the requested revisions.`
            : `Please upload your Phase 2 presentation for ${startup}.`,
          type: 'warning',
          link,
        });
      }
      if (emailOn(ctx, KEY)) {
        await deliverEmail(to, isRevision ? `⏳ Your revision for ${startup} is still pending` : `📊 Upload your Phase 2 deck: ${startup}`, buildEmail({
          title: isRevision ? 'Revision Still Pending' : 'Phase 2 Presentation Needed',
          greeting: 'Dear Founders,',
          paragraphs: isRevision
            ? [
                `It has been ${days} days since the PIERC team requested revisions to **${startup}**. Your application stays on hold until the changes are submitted.`,
                app.revisionRemarks ? `Requested changes: ${app.revisionRemarks}` : 'Please review the remarks on your application page.',
              ]
            : [
                `Congratulations again on being selected for Phase 2 with **${startup}**! We haven't received your Phase 2 presentation yet.`,
                'Please upload it on the portal so we can schedule your evaluation session.',
              ],
          ctaText: isRevision ? 'Submit Revision' : 'Upload Presentation',
          ctaLink: `${APP_URL}${link}`,
        }));
      }
      await docSnap.ref.set({ automatedNotices: { [flagKey]: { count: prev.count + 1, lastAt: ctx.now } } }, { merge: true });
    }
  }

  // (c) Registered (within the last 60 days) but never applied — once
  if (ruleOn(ctx.settings, 'nudge_no_application')) {
    const KEY = 'nudge_no_application';
    const afterMs = numParam(ctx.settings, KEY, 'afterDays') * DAY;
    const recentUsers = await db.collection('users').where('createdAt', '>=', ctx.now - Math.max(60 * DAY, afterMs + 30 * DAY)).get();
    const candidates = recentUsers.docs
      .map(d => ({ id: d.id, uid: d.id, ...d.data() } as Doc))
      .filter(u => (u.role || 'user') === 'user' && u.email && u.createdAt <= ctx.now - afterMs && !u.automatedNotices?.nudge_noApplication && wantsEmail(u, 'applications'));
    if (candidates.length) {
      const appDocs = (await db.collection('applications').select('userId', 'userEmail', 'data.teamMembers').get()).docs;
      const applicantUids = new Set<string>();
      const applicantEmails = new Set<string>();
      for (const d of appDocs) {
        const data = d.data();
        if (data.userId) applicantUids.add(data.userId);
        for (const email of founderEmails({ id: d.id, ...data })) {
          applicantEmails.add(email.toLowerCase());
        }
      }
      for (const u of candidates.filter(c => !applicantUids.has(c.uid) && !applicantEmails.has((c.email || '').trim().toLowerCase()))) {
        ctx.log.push({ job: 'inactivity', action: `registered, never applied: ${u.displayName || u.email}`, to: emailOn(ctx, KEY) ? [u.email] : [] });
        if (ctx.dryRun) continue;
        if (inAppOn(ctx, KEY)) {
          await notifyInApp([u.uid], { title: 'Ready to apply?', message: 'Explore PIERC programmes and submit your startup idea.', link: '/dashboard/programmes' });
        }
        if (emailOn(ctx, KEY)) {
          await deliverEmail([u.email], '🚀 Take the next step with your startup idea', buildEmail({
            title: 'Your Startup Journey Starts Here',
            greeting: `Hi ${u.displayName || 'there'},`,
            paragraphs: [
              "Thanks for joining the PIERC Portal! We noticed you haven't applied to a programme yet.",
              'PIERC offers incubation, mentorship, seed funding support and FabLab prototyping. Applying takes about 15 minutes, and you can add your team members as you go.',
            ],
            ctaText: 'Browse Programmes',
            ctaLink: `${APP_URL}/dashboard/programmes`,
          }));
        }
        await db.collection('users').doc(u.uid).set({ automatedNotices: { nudge_noApplication: ctx.now } }, { merge: true });
      }
    }
  }

  // (d) Incubated founder hasn't logged in for a while — at most once per period
  if (ruleOn(ctx.settings, 'nudge_inactive_founder')) {
    const KEY = 'nudge_inactive_founder';
    const afterMs = numParam(ctx.settings, KEY, 'afterDays') * DAY;
    const incubated = await db.collection('applications').where('status', '==', 'Incubated').get();
    const owners = await getUsers(incubated.docs.map(d => d.data().userId));
    for (const docSnap of incubated.docs) {
      const app = { id: docSnap.id, ...docSnap.data() } as Doc;
      const owner = owners[app.userId];
      // Only users whose logins are tracked; avoids nudging everyone on the first run.
      if (!owner?.lastLoginAt || ctx.now - owner.lastLoginAt < afterMs) continue;
      const last = owner.automatedNotices?.nudge_inactive || 0;
      if (ctx.now - last < afterMs || !wantsEmail(owner, 'applications')) continue;

      const startup = startupNameOf(app);
      const days = Math.floor((ctx.now - owner.lastLoginAt) / DAY);
      ctx.log.push({ job: 'inactivity', action: `incubated founder inactive ${days}d: ${startup}`, to: emailOn(ctx, KEY) && owner.email ? [owner.email] : [] });
      if (ctx.dryRun) continue;

      if (inAppOn(ctx, KEY)) {
        await notifyInApp([owner.uid], {
          title: 'We miss you!',
          message: `Check in on ${startup}'s milestones and reports.`,
          link: `/dashboard/applications/${app.id}`,
        });
      }
      if (emailOn(ctx, KEY) && owner.email) {
        await deliverEmail([owner.email], `👋 Checking in on ${startup}`, buildEmail({
          title: 'Checking In',
          greeting: `Hi ${owner.displayName || 'there'},`,
          paragraphs: [
            `It has been ${days} days since you last visited the PIERC Portal. Keeping your milestones and monthly reports up to date helps your mentor support you and keeps your incubation on track.`,
          ],
          details: [
            ['Startup', startup],
            ['Milestones completed', `${(app.milestones || []).filter((m: any) => m.status === 'Completed').length} of ${(app.milestones || []).length}`],
            ['Mentor', app.mentorName],
          ],
          ctaText: 'Open My Startup',
          ctaLink: `${APP_URL}/dashboard/applications/${app.id}`,
        }));
      }
      await db.collection('users').doc(owner.uid).set({ automatedNotices: { nudge_inactive: ctx.now } }, { merge: true });
    }
  }
}

/* -------------------------------------------------------------- */

const JOBS: Record<Job, (ctx: RunContext) => Promise<void>> = {
  meetings: meetingReminders,
  evaluations: evaluationReminders,
  reports: monthlyReportReminders,
  inactivity: inactivityNudges,
};

/** Scheduler (CRON_SECRET) or a signed-in super admin (preview only). */
async function authorize(request: Request): Promise<'scheduler' | 'super_admin' | null> {
  const provided =
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
    request.headers.get('x-cron-secret')?.trim() ||
    '';
  const secret = process.env.CRON_SECRET;
  if (secret && provided === secret) return 'scheduler';
  if (!provided || provided.split('.').length !== 3) return null; // not a JWT
  try {
    const decoded = await adminAuth().verifyIdToken(provided);
    const user = await adminDb().collection('users').doc(decoded.uid).get();
    return user.data()?.role === 'super_admin' ? 'super_admin' : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const caller = await authorize(request);
  if (!caller) {
    if (!process.env.CRON_SECRET) {
      return NextResponse.json({ success: false, error: 'CRON_SECRET is not configured on the server.' }, { status: 500 });
    }
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  // Super admins can only preview; real sends come from the scheduler.
  const dryRun = caller === 'super_admin' || ['1', 'true', 'yes'].includes(url.searchParams.get('dryRun') || '');
  const only = (url.searchParams.get('only') || '').split(',').map(s => s.trim()).filter(Boolean) as Job[];
  const jobs = only.length ? ALL_JOBS.filter(j => only.includes(j)) : ALL_JOBS;

  const settings = await getNotificationSettings(true);
  const now = Date.now();
  const hour = istParts(now).hour;
  const { start, end } = settings.quietHours;
  const ctx: RunContext = { now, dryRun, daytime: hour >= start && hour < end, settings, log: [] };

  const errors: Record<string, string> = {};
  if (!settings.paused) {
    for (const job of jobs) {
      try {
        await JOBS[job](ctx);
      } catch (error: any) {
        console.error(`[cron/notifications] ${job} failed:`, error);
        errors[job] = error?.message || String(error);
      }
    }
  }

  const summary = {
    success: Object.keys(errors).length === 0,
    dryRun,
    paused: settings.paused,
    ranAt: new Date(now).toISOString(),
    withinSendingHours: ctx.daytime,
    jobs,
    count: ctx.log.length,
    log: ctx.log,
    errors,
  };

  // Record real runs so Settings → Notifications can show the scheduler's health.
  if (!dryRun) {
    await adminDb().collection(STATUS_DOC.collection).doc(STATUS_DOC.id).set({
      lastRunAt: now,
      lastRunSuccess: summary.success,
      lastRunCount: ctx.log.length,
      lastRunPaused: settings.paused,
      lastRunErrors: errors,
      lastRunLog: ctx.log.slice(0, 50),
    }, { merge: true }).catch(err => console.warn('Could not record cron status:', err));
  }

  return NextResponse.json(summary);
}
