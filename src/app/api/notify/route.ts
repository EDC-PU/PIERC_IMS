import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import {
  getApplication,
  getMeeting,
  notifyEvaluationSubmitted,
  notifyMeetingRescheduled,
  notifyMenteeActivity,
  notifyRevisionSubmitted,
  evaluationDocId,
  type Doc,
  type MenteeActivityKind,
  type PhaseKey,
} from '@/lib/server/notifications';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Event notifications triggered from the browser after a user action.
 * The caller is verified with their Firebase ID token and must be allowed
 * to act on the record; recipients are resolved here with admin access.
 *
 * POST { event, applicationId?, meetingId?, ... }
 */
const ACTIVITY_KINDS: MenteeActivityKind[] = ['milestone_completed', 'milestone_updated', 'report_submitted', 'deck_uploaded', 'profile_updated'];
const PHASE_KEYS: PhaseKey[] = ['Phase_1', 'Phase_2', 'Final_Review'];

function isAdminRole(role?: string) {
  return role === 'admin' || role === 'super_admin';
}

function isFounderOrTeam(app: Doc, uid: string, email?: string) {
  if (app.userId === uid) return true;
  const e = (email || '').toLowerCase();
  return !!e && ((app.data?.teamMembers || []) as any[]).some(m => String(m?.email || '').toLowerCase() === e);
}

const forbidden = () => NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
const badRequest = (error: string) => NextResponse.json({ success: false, error }, { status: 400 });

export async function POST(request: Request) {
  // 1. Authenticate
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  let uid: string;
  let email: string | undefined;
  try {
    const decoded = await adminAuth().verifyIdToken(token);
    uid = decoded.uid;
    email = decoded.email;
  } catch {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const callerSnap = await adminDb().collection('users').doc(uid).get();
  const caller = callerSnap.data() || {};
  const role: string = caller.role || 'user';
  const actorName: string = caller.displayName || email || 'A user';

  const body = await request.json().catch(() => ({}));
  const event = String(body.event || '');

  try {
    switch (event) {
      /* Founder resubmitted after a revision request */
      case 'revision_submitted': {
        const app = await getApplication(String(body.applicationId || ''));
        if (!app) return badRequest('Application not found');
        if (!isAdminRole(role) && !isFounderOrTeam(app, uid, email)) return forbidden();
        if (app.status !== 'Revision Submitted') return badRequest('Application is not in Revision Submitted state');
        await notifyRevisionSubmitted(app, actorName);
        break;
      }

      /* Evaluator submitted a score */
      case 'evaluation_submitted': {
        const app = await getApplication(String(body.applicationId || ''));
        const phaseKey = body.phaseKey as PhaseKey;
        if (!app) return badRequest('Application not found');
        if (!PHASE_KEYS.includes(phaseKey)) return badRequest('Invalid phase');
        if (!isAdminRole(role) && role !== 'mentor') return forbidden();
        const evalSnap = await adminDb().collection('evaluations').doc(evaluationDocId(app.id, uid, phaseKey)).get();
        if (!evalSnap.exists) return badRequest('No evaluation found for this evaluator');
        await notifyEvaluationSubmitted(app, uid, phaseKey);
        break;
      }

      /* Founder activity the mentor should know about */
      case 'mentee_activity': {
        const app = await getApplication(String(body.applicationId || ''));
        const kind = body.kind as MenteeActivityKind;
        if (!app) return badRequest('Application not found');
        if (!ACTIVITY_KINDS.includes(kind)) return badRequest('Invalid activity');
        const allowed = isAdminRole(role) || isFounderOrTeam(app, uid, email) || (role === 'mentor' && app.mentorId === uid);
        if (!allowed) return forbidden();
        const detail = String(body.detail || '').slice(0, 600) || 'An update was made.';
        const reportMonth = typeof body.reportMonth === 'string' && /^month\d+$/.test(body.reportMonth) ? body.reportMonth : undefined;
        await notifyMenteeActivity(app, kind, detail, { reportMonth });
        break;
      }

      /* Admin moved a meeting */
      case 'meeting_rescheduled': {
        if (!isAdminRole(role)) return forbidden();
        const meeting = await getMeeting(String(body.meetingId || ''));
        if (!meeting) return badRequest('Meeting not found');
        const previous = Number(body.previousStartTime);
        if (!previous || Number.isNaN(previous)) return badRequest('previousStartTime is required');
        await notifyMeetingRescheduled(meeting, previous);
        break;
      }

      default:
        return badRequest(`Unknown event: ${event}`);
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error(`/api/notify (${event}) failed:`, error);
    return NextResponse.json({ success: false, error: 'Notification failed' }, { status: 500 });
  }
}
