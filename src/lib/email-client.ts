import { auth } from '@/lib/firebase';
import type { CalendarEventPayload } from '@/lib/ics-generator';

export type { CalendarEventPayload };

/**
 * Client-side helper to trigger email notifications via the server-side API.
 * Automatically attaches the authenticated Firebase ID token for verification.
 */
export async function triggerEmailNotification(options: {
  to: string | string[];
  subject: string;
  html: string;
  attachPhase2Template?: boolean;
  calendarEvent?: CalendarEventPayload;
  icsContent?: string;
  icsFilename?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const currentUser = auth.currentUser;
    if (currentUser) {
      const token = await currentUser.getIdToken();
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch('/api/send-email', {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to send email notification');
    }

    return { success: true };
  } catch (error: any) {
    console.error('triggerEmailNotification failed:', error);
    return { success: false, error: error.message || String(error) };
  }
}

export type PortalEvent =
  | { event: 'revision_submitted'; applicationId: string }
  | { event: 'evaluation_submitted'; applicationId: string; phaseKey: 'Phase_1' | 'Phase_2' | 'Final_Review' }
  | {
      event: 'mentee_activity';
      applicationId: string;
      kind: 'milestone_completed' | 'milestone_updated' | 'report_submitted' | 'deck_uploaded' | 'profile_updated';
      detail: string;
      reportMonth?: string;
    }
  | { event: 'meeting_rescheduled'; meetingId: string; previousStartTime: number };

/**
 * Tells the server something happened so it can notify the right people
 * (admins, mentors, team members) with emails and in-app notifications.
 * Recipients are resolved server-side, so this works for founders and mentors
 * too, who can't look up other users from the browser.
 * Never throws: a failed notification must not break the user's action.
 */
export async function triggerPortalEvent(payload: PortalEvent): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) return { success: false, error: 'Not signed in' };
    const token = await currentUser.getIdToken();
    const response = await fetch('/api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Notification failed (${response.status})`);
    return { success: true };
  } catch (error: any) {
    console.error(`triggerPortalEvent(${payload.event}) failed:`, error);
    return { success: false, error: error?.message || String(error) };
  }
}
