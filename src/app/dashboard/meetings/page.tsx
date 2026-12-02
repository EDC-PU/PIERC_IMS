'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import { auth, db } from '@/lib/firebase';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { collection, onSnapshot, addDoc, updateDoc, doc, query, where } from 'firebase/firestore';
import { Application, Meeting, UserProfile } from '@/types';
import { triggerEmailNotification, triggerPortalEvent } from '@/lib/email-client';
import { getMeetingScheduledEmailHtml, getMeetingCancelledEmailHtml } from '@/lib/email-templates';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AnimatedNumber, AnimatedPillTabs, LivePulseBadge, CardHoverEffect } from '@/components/ui/animated';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Video,
  Search,
  Users,
  CheckCircle2,
  ChevronRight,
  Info,
  CalendarDays,
  ChevronLeft,
  LayoutDashboard,
  Send,
  MoreVertical,
  Download,
  Sparkles,
  ExternalLink,
  Loader2,
  Check,
  ChevronDown,
  X
} from 'lucide-react';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { compareValues, useTableSort, type SortDirection, type TableSort } from '@/lib/use-table-sort';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/components/ui/popover';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, addMonths, subMonths, isPast } from 'date-fns';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { exportToCSV } from '@/lib/export';
import { Skeleton, StatsGridSkeleton, TableSkeleton } from '@/components/ui/skeleton';
import { RichEmptyState } from '@/components/ui/empty-state';

export default function MeetingsPage() {
  const { user: currentUser } = useAuthStore();
  const [applications, setApplications] = useState<Application[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [evaluators, setEvaluators] = useState<UserProfile[]>([]);
  const [allUsers, setAllUsers] = useState<Record<string, UserProfile>>({});
  const [selectedApps, setSelectedApps] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentMonth, setCurrentMonth] = useState(new Date());

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('date-desc');

  // Filtered & Sorted Meetings
  // Sorted further down (see filteredAndSortedMeetings), once evaluation data is in scope.
  const filteredMeetings = meetings
    .filter(m => {
      const queryText = searchQuery.toLowerCase();
      const matchesSearch =
        m.title.toLowerCase().includes(queryText) ||
        (m.description && m.description.toLowerCase().includes(queryText)) ||
        (m.location && m.location.toLowerCase().includes(queryText)) ||
        m.mode.toLowerCase().includes(queryText);

      const matchesStatus = statusFilter === 'all' || m.status === statusFilter;
      return matchesSearch && matchesStatus;
    });

  // Form State
  const [meetingDate, setMeetingDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [meetingTime, setMeetingTime] = useState('10:00');
  const [mode, setMode] = useState<'Online' | 'Offline'>('Offline');
  const [venue, setVenue] = useState('PIERC Office, BBA Building, Behind Admin Block, Parul University, Vadodara.');
  const [meetingLink, setMeetingLink] = useState('https://meet.google.com/');
  const [isGeneratingMeet, setIsGeneratingMeet] = useState(false);
  const [selectedEvaluators, setSelectedEvaluators] = useState<string[]>([]);
  const [evaluatorSearch, setEvaluatorSearch] = useState('');
  const [evaluations, setEvaluations] = useState<any>({});
  // Reschedule dialog
  const [rescheduleMeeting, setRescheduleMeeting] = useState<Meeting | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [rescheduleMode, setRescheduleMode] = useState<'Online' | 'Offline'>('Offline');
  const [rescheduleVenue, setRescheduleVenue] = useState('');
  const [rescheduleLink, setRescheduleLink] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [activePhase, setActivePhase] = useState('phase1');

  // Auto-generate Google Meet link via Google Meet API
  const handleCreateViaGoogleMeetApi = async () => {
    setIsGeneratingMeet(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/meetings.space.created');
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken;

      if (!token) {
        throw new Error('Google OAuth access token was not returned. Please check popup permissions.');
      }

      // Call Google Meet REST API v2 spaces endpoint
      const res = await fetch('https://meet.googleapis.com/v2/spaces', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({})
      });

      const data = await res.json();
      if (data.error) {
        throw new Error(data.error.message || 'Google Meet API returned an error');
      }

      if (data.meetingUri) {
        setMeetingLink(data.meetingUri);
        toast.success('Live Google Meet space generated!', {
        });
      }
    } catch (err: any) {
      console.warn('Google Meet API creation error:', err);
      toast.error('Google Meet space notice', {
        description: err?.message || 'Could not create space automatically. Please open meet.google.com/new to get your link.'
      });
    } finally {
      setIsGeneratingMeet(false);
    }
  };

  useEffect(() => {
    if (!currentUser) return;

    // Fetch Evaluations (subcollection approach: collectionGroup)
    // For simplicity, we load evaluations per application when needed.
    // Skipping global evaluation load here; evaluate page handles it.

    const isAdmin = currentUser.role === 'admin' || currentUser.role === 'super_admin';

    // Fetch Applications
    const appsCol = collection(db, 'applications');
    const appsQuery = isAdmin
      ? appsCol
      : query(appsCol, where('userId', '==', currentUser.uid));
    const unsubscribeApps = onSnapshot(appsQuery, (snapshot) => {
      const appList = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as Application[];
      setApplications(appList);
      setLoading(false);
    }, (error) => {
      console.error('Applications listener error:', error);
      setLoading(false);
    });

    // Fetch Meetings from top-level meetings collection
    const meetingsCol = collection(db, 'meetings');
    const meetingsQuery = isAdmin
      ? meetingsCol
      : query(meetingsCol, where('attendees', 'array-contains', currentUser.uid));
    const unsubscribeMeetings = onSnapshot(meetingsQuery, (snapshot) => {
      const allMeetings = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as Meeting[];
      setMeetings(allMeetings.sort((a, b) => a.startTime - b.startTime));
    }, (error) => {
      console.error('Meetings listener error:', error);
    });

    let unsubscribeUsers: (() => void) | undefined;

    if (isAdmin) {
      const usersCol = collection(db, 'users');
      unsubscribeUsers = onSnapshot(usersCol, (snapshot) => {
        const userMap: Record<string, UserProfile> = {};
        const list = snapshot.docs.map(d => { const u = d.data() as UserProfile; userMap[u.uid] = u; return u; });
        setAllUsers(userMap);
        setEvaluators(list.filter(u => u.role === 'mentor' || u.role === 'admin' || u.role === 'super_admin'));
      });
    }

    // Submitted evaluations → evaluations[appId][evaluatorId][Phase_X], used by the
    // "Pending / Completed Evaluators" columns. Admins can read all evaluations.
    let unsubscribeEvaluations: (() => void) | undefined;
    if (isAdmin) {
      unsubscribeEvaluations = onSnapshot(collection(db, 'evaluations'), (snapshot) => {
        const map: Record<string, Record<string, Record<string, any>>> = {};
        snapshot.docs.forEach(d => {
          const ev = d.data() as any;
          const phaseKey = String(ev.phase || '').replace(/ /g, '_');
          if (!ev.applicationId || !ev.evaluatorId || !phaseKey) return;
          ((map[ev.applicationId] ||= {})[ev.evaluatorId] ||= {})[phaseKey] = ev;
        });
        setEvaluations(map);
      }, (error) => console.warn('Evaluations listener error:', error?.message));
    }

    return () => {
      unsubscribeApps();
      unsubscribeMeetings();
      if (unsubscribeUsers) unsubscribeUsers();
      if (unsubscribeEvaluations) unsubscribeEvaluations();
    };
  }, [currentUser]);

  // Categorization Logic
  const getAppMeetingCount = (appId: string) => meetings.filter(m => m.applicationId === appId).length;

  const hasScheduledMeeting = (appId: string, phase: string) => {
    return meetings.some(m => {
      if (m.applicationId !== appId || m.status !== 'Scheduled') return false;
      const titleLower = m.title.toLowerCase();
      if (phase === 'phase1') return titleLower.includes('phase 1');
      if (phase === 'phase2') return titleLower.includes('phase 2');
      if (phase === 'review') return titleLower.includes('final review') || titleLower.includes('review meeting');
      return false;
    });
  };

  const getPreRevisionStatus = (app: Application) => {
    if (!app.timeline) return 'Submitted';
    const reversedTimeline = [...app.timeline].reverse();
    const found = reversedTimeline.find(
      (event: any) => event.status !== 'Revision Needed' && event.status !== 'Revision Submitted'
    );
    return found ? found.status : 'Submitted';
  };

  const phase1Apps = applications.filter(app => {
    if (app.status === 'Revision Submitted') {
      const preStatus = getPreRevisionStatus(app);
      const isPhase1 = preStatus === 'Submitted' || preStatus === 'Under Review' || preStatus === 'Shortlisted' || preStatus === 'Phase 1 Evaluation' || preStatus === 'Revision Needed';
      return isPhase1 && !hasScheduledMeeting(app.id, 'phase1');
    }
    return (app.status === 'Submitted' || app.status === 'Under Review' || app.status === 'Phase 1 Evaluation' || app.status === 'Revision Needed' || app.status === 'Shortlisted')
      && !hasScheduledMeeting(app.id, 'phase1');
  });

  const phase2Apps = applications.filter(app => {
    if (app.status === 'Revision Submitted') {
      const preStatus = getPreRevisionStatus(app);
      const isPhase2 = preStatus === 'Phase 2 Selected' || preStatus === 'Phase 2 Evaluation';
      return isPhase2 && !hasScheduledMeeting(app.id, 'phase2');
    }
    return (app.status === 'Phase 2 Selected' || app.status === 'Phase 2 Evaluation')
      && !hasScheduledMeeting(app.id, 'phase2');
  });

  const reviewApps = applications.filter(app => {
    if (app.status === 'Revision Submitted') {
      const preStatus = getPreRevisionStatus(app);
      const isReview = preStatus === 'Cohort Selected' || preStatus === 'Final Review';
      return isReview && !hasScheduledMeeting(app.id, 'review');
    }
    return (app.status === 'Cohort Selected' || app.status === 'Final Review')
      && !hasScheduledMeeting(app.id, 'review');
  });

  const historyMeetings = meetings.filter(m => isPast(m.startTime));

  const getCurrentList = () => {
    if (activePhase === 'phase1') return phase1Apps;
    if (activePhase === 'phase2') return phase2Apps;
    if (activePhase === 'review') return reviewApps;
    return [];
  };

  const toggleSelect = (id: string) => {
    setSelectedApps(prev =>
      prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id]
    );
  };

  const handleBulkSchedule = async () => {
    if (selectedApps.length === 0) {
      toast.error('Select at least one project');
      return;
    }
    try {
      const [year, month, day] = meetingDate.split('-').map(Number);
      const [hours, minutes] = meetingTime.split(':').map(Number);
      const startDate = new Date(year, month - 1, day, hours, minutes);
      const startTimestamp = startDate.getTime();

      if (isNaN(startTimestamp)) {
        toast.error('Invalid date or time selected');
        return;
      }

      if (startTimestamp < Date.now()) {
        toast.error('Cannot schedule meetings in the past. Please select a future date and time.');
        return;
      }

      const promises = selectedApps.map(async (appId) => {
        const app = applications.find(a => a.id === appId);
        if (!app) {
          console.warn(`Application ${appId} not found during bulk scheduling`);
          return;
        }

        const phaseTitle = activePhase === 'phase1' ? 'Phase 1 Evaluation' :
          activePhase === 'phase2' ? 'Phase 2 Evaluation' : 'Final Review Meeting';

        const isPhase1 = activePhase === 'phase1';
        const attendeesList = Array.from(new Set([
          currentUser!.uid,
          ...(!isPhase1 && selectedEvaluators.length > 0 ? selectedEvaluators : []),
          app.userId
        ]));

        const meetingData = {
          applicationId: appId,
          title: `${phaseTitle}: ${app.data?.startupTitle || app.programmeTitle || 'Project'}`,
          startTime: startTimestamp,
          endTime: startTimestamp + (60 * 60 * 1000),
          mode: mode as any,
          location: mode === 'Offline' ? venue : 'Online',
          link: mode === 'Online' ? meetingLink : '',
          attendees: attendeesList,
          status: 'Scheduled',
          description: `${phaseTitle} session bulk-scheduled.`
        };

        // Single write to top-level meetings collection
        const newMeetingDoc = await addDoc(collection(db, 'meetings'), meetingData);
        // Patch the id field back onto the document
        await updateDoc(doc(db, 'meetings', newMeetingDoc.id), { id: newMeetingDoc.id });

        // Push Notifications to all attendees
        const attendees = Array.from(new Set([
          app.userId,
          ...(!isPhase1 && selectedEvaluators.length > 0 ? selectedEvaluators : []),
          currentUser!.uid
        ]));
        const notifyPromises = attendees.map(uid =>
          addDoc(collection(db, 'notifications', uid, 'items'), {
            userId: uid,
            title: 'New Meeting Scheduled',
            message: `Your ${phaseTitle} session for ${app.data?.startupTitle || app.programmeTitle} is scheduled for ${format(startTimestamp, 'MMM dd, hh:mm a')}.`,
            type: 'info',
            read: false,
            timestamp: Date.now(),
            link: '/dashboard/meetings'
          })
        );
        await Promise.all(notifyPromises);

        // Send email invitations to attendees
        const startupName = app.data?.startupName || app.data?.startupTitle || 'Innovation Project';
        const teamEmails = [
          app.userEmail,
          ...(app.data?.teamMembers || []).map((m: any) => m.email)
        ].filter(Boolean);

        const mentorEmails = !isPhase1 && selectedEvaluators.length > 0
          ? selectedEvaluators.map(uid => allUsers[uid]?.email).filter(Boolean)
          : [];
        const allRecipientEmails = [...teamEmails, ...mentorEmails].filter(Boolean);

        if (allRecipientEmails.length > 0) {
          const formattedDate = format(startTimestamp, 'MMMM dd, yyyy');
          const formattedTime = format(startTimestamp, 'hh:mm a');
          const locationDetails = mode === 'Offline' ? venue : 'Online';

          triggerEmailNotification({
            to: allRecipientEmails,
            subject: `📅 Session Scheduled: ${phaseTitle} - ${startupName}`,
            html: getMeetingScheduledEmailHtml({
              startupName,
              phaseTitle,
              formattedDate,
              formattedTime,
              mode,
              locationDetails,
              meetingLink: meetingLink || undefined,
              viewLink: `${window.location.origin}/dashboard/meetings`,
            }),
            calendarEvent: {
              title: `${phaseTitle}: ${startupName}`,
              description: `PIERC Evaluation Session\nStartup: ${startupName}\nPhase: ${phaseTitle}\nMode: ${mode} (${locationDetails})${meetingLink ? `\nJoin Link: ${meetingLink}` : ''}\n\nView details: ${window.location.origin}/dashboard/meetings`,
              location: mode === 'Online' && meetingLink ? meetingLink : locationDetails,
              startTime: startTimestamp,
              endTime: startTimestamp + (60 * 60 * 1000),
              url: meetingLink || `${window.location.origin}/dashboard/meetings`,
              status: 'CONFIRMED',
              method: 'REQUEST',
              organizerName: 'Parul Innovation & Entrepreneurship Research Centre (PIERC)',
              // Stable id so later reschedules/cancellations update this calendar entry
              uid: `meeting-${newMeetingDoc.id}@pierc.org`,
              sequence: 0,
              filename: `meeting-${startupName.toLowerCase().replace(/[^a-z0-9]/g, '-')}.ics`,
            },
          }).catch(err => console.error('Failed to send meeting scheduling email:', err));
        }
      });
      await Promise.all(promises);
      toast.success(`Scheduled meetings for ${selectedApps.length} project(s)`);
      setSelectedApps([]);
      setSelectedEvaluators([]);
    } catch (error) {
      console.error('Scheduling error:', error);
      toast.error('Scheduling failed. Please check your inputs.');
    }
  };

  const handleUpdateMeetingStatus = async (meeting: Meeting, newStatus: 'Scheduled' | 'Completed' | 'Cancelled' | 'Absent') => {
    try {
      await updateDoc(doc(db, 'meetings', meeting.id), { status: newStatus });
      toast.success(`Meeting status updated to ${newStatus}`);

      if (newStatus === 'Cancelled') {
        const app = applications.find(a => a.id === meeting.applicationId);
        const teamEmails = app ? [app.userEmail, ...(app.data?.teamMembers || []).map((m: any) => m.email)] : [];
        const attendeeEmails = (meeting.attendees || []).map(uid => allUsers[uid]?.email);
        const allRecipientEmails = Array.from(new Set([...teamEmails, ...attendeeEmails])).filter(Boolean);

        if (allRecipientEmails.length > 0) {
          const formattedDate = format(meeting.startTime, 'MMMM dd, yyyy');
          const formattedTime = format(meeting.startTime, 'hh:mm a');

          triggerEmailNotification({
            to: allRecipientEmails,
            subject: `❌ Meeting Cancelled: ${meeting.title}`,
            html: getMeetingCancelledEmailHtml({
              meetingTitle: meeting.title,
              formattedDate,
              formattedTime,
            }),
            calendarEvent: {
              title: meeting.title,
              description: `This session has been cancelled in the PIERC Portal.`,
              location: meeting.location || (meeting.mode === 'Online' ? meeting.link : undefined),
              startTime: meeting.startTime,
              endTime: meeting.endTime || (meeting.startTime + 30 * 60 * 1000),
              status: 'CANCELLED',
              method: 'CANCEL',
              organizerName: 'Parul Innovation & Entrepreneurship Research Centre (PIERC)',
              uid: `meeting-${meeting.id}@pierc.org`,
              sequence: ((meeting as any).rescheduleCount || 0) + 1,
              filename: 'cancelled-meeting.ics',
            },
          }).catch(err => console.error('Failed to send meeting cancellation email:', err));
        }
      }
    } catch (error) {
      console.error('Failed to update meeting status:', error);
      toast.error('Failed to update meeting status');
    }
  };

  // Reschedule (admin) — moves the meeting, resets reminders, emails everyone a new invite
  const openReschedule = (meeting: Meeting) => {
    setRescheduleMeeting(meeting);
    setRescheduleDate(format(meeting.startTime, 'yyyy-MM-dd'));
    setRescheduleTime(format(meeting.startTime, 'HH:mm'));
    setRescheduleMode(meeting.mode === 'Online' ? 'Online' : 'Offline');
    setRescheduleVenue(meeting.mode === 'Online' ? venue : (meeting.location || venue));
    setRescheduleLink(meeting.link || meetingLink);
    setRescheduleReason('');
  };

  const handleRescheduleMeeting = async () => {
    if (!rescheduleMeeting) return;
    const [year, month, day] = rescheduleDate.split('-').map(Number);
    const [hours, minutes] = rescheduleTime.split(':').map(Number);
    const start = new Date(year, month - 1, day, hours, minutes).getTime();
    if (isNaN(start)) return toast.error('Please choose a valid date and time.');
    if (start < Date.now()) return toast.error('Cannot reschedule to a time in the past.');
    if (rescheduleMode === 'Online' && !rescheduleLink.trim()) return toast.error('Please add the meeting link.');
    if (rescheduleMode === 'Offline' && !rescheduleVenue.trim()) return toast.error('Please add the venue.');

    const previousStartTime = rescheduleMeeting.startTime;
    const duration = (rescheduleMeeting.endTime || previousStartTime + 60 * 60 * 1000) - previousStartTime;
    setIsRescheduling(true);
    try {
      await updateDoc(doc(db, 'meetings', rescheduleMeeting.id), {
        startTime: start,
        endTime: start + duration,
        mode: rescheduleMode,
        location: rescheduleMode === 'Offline' ? rescheduleVenue.trim() : 'Online',
        link: rescheduleMode === 'Online' ? rescheduleLink.trim() : '',
        status: 'Scheduled',
        rescheduleCount: ((rescheduleMeeting as any).rescheduleCount || 0) + 1,
        rescheduleReason: rescheduleReason.trim() || null,
        rescheduledAt: Date.now(),
        rescheduledBy: currentUser?.uid || null,
        // New time → reminders should go out again
        remindersSent: {},
      });
      const result = await triggerPortalEvent({ event: 'meeting_rescheduled', meetingId: rescheduleMeeting.id, previousStartTime });
      if (result.success) toast.success('Meeting rescheduled. Attendees have been notified.');
      else toast.warning('Meeting rescheduled, but the notification emails could not be sent.');
      setRescheduleMeeting(null);
    } catch (error) {
      console.error('Failed to reschedule meeting:', error);
      toast.error('Failed to reschedule meeting.');
    } finally {
      setIsRescheduling(false);
    }
  };

  const handleExportMeetings = () => {
    const headers = [
      'Meeting ID',
      'Title',
      'Application ID',
      'Date & Time',
      'Mode',
      'Venue',
      'Meeting Link',
      'Status',
      'Attendees Count'
    ];
    const keys = [
      'id',
      'title',
      'applicationId',
      'formattedTime',
      'mode',
      'venue',
      'meetingLink',
      'status',
      'attendeesCount'
    ];

    const dataToExport = meetings.map(m => ({
      ...m,
      formattedTime: m.startTime ? format(new Date(m.startTime), 'yyyy-MM-dd HH:mm:ss') : 'N/A',
      attendeesCount: m.attendees?.length || 0
    }));

    exportToCSV(dataToExport, 'meetings_report.csv', headers, keys);
  };

  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'super_admin';
  const days = eachDayOfInterval({ start: startOfMonth(currentMonth), end: endOfMonth(currentMonth) });

  const scheduledCount = meetings.filter(m => m.status === 'Scheduled').length;
  const todaysCount = meetings.filter(m => isSameDay(m.startTime, new Date())).length;
  const meetingTabs = isAdmin
    ? [
      { id: 'phase1', label: `Phase 1 (${phase1Apps.length})` },
      { id: 'phase2', label: `Phase 2 (${phase2Apps.length})` },
      { id: 'review', label: `Review Meeting (${reviewApps.length})` },
      { id: 'calendar', label: 'Calendar View' },
      { id: 'history', label: 'History' },
    ]
    : [
      { id: 'calendar', label: 'Calendar View' },
      { id: 'history', label: 'History' },
    ];

  // Which evaluators have / haven't submitted for a meeting's phase.
  const getMeetingEvaluatorStatus = (m: Meeting) => {
    const phaseKey = m.title.toLowerCase().includes('phase 1') ? 'Phase_1' :
      m.title.toLowerCase().includes('phase 2') ? 'Phase_2' : 'Final_Review';

    const attendees = m.attendees || [];
    // Filter for evaluators only (roles: admin, super_admin, mentor)
    const evaluatorIds = attendees.filter(uid => {
      const role = allUsers[uid]?.role;
      return role === 'admin' || role === 'super_admin' || role === 'mentor';
    });

    // For Phase 1, check all evaluations submitted since no specific panelist was assigned
    const completed = Object.keys(evaluations[m.applicationId] || {}).filter(uid =>
      evaluations[m.applicationId]?.[uid]?.[phaseKey]
    );
    const pending = phaseKey === 'Phase_1'
      ? []
      : evaluatorIds.filter(uid =>
        !evaluations[m.applicationId]?.[uid]?.[phaseKey]
      );
    return { phaseKey, pending, completed };
  };

  // Meeting history: one sort state ("<column>-<asc|desc>") drives the dropdown and the column headers.
  type MeetingSortKey = 'date' | 'title' | 'applicant' | 'venue' | 'pending' | 'completed';
  const meetingSortAccessors: Record<MeetingSortKey, (m: Meeting) => unknown> = {
    date: (m) => m.startTime,
    title: (m) => m.title,
    applicant: (m) => applications.find(a => a.id === m.applicationId)?.data?.startupTitle,
    venue: (m) => (m.mode === 'Online' ? `Online ${m.link || ''}` : m.location),
    pending: (m) => new Set(getMeetingEvaluatorStatus(m).pending).size,
    completed: (m) => getMeetingEvaluatorStatus(m).completed.length,
  };
  const [meetingSortColumn, meetingSortDirection] = sortBy.split('-') as [MeetingSortKey, SortDirection];
  const filteredAndSortedMeetings = [...filteredMeetings].sort((a, b) => {
    const get = meetingSortAccessors[meetingSortColumn] ?? meetingSortAccessors.date;
    return compareValues(get(a), get(b), meetingSortDirection === 'asc' ? 'asc' : 'desc');
  });
  const meetingHeaderSort: TableSort<MeetingSortKey> = {
    sortKey: meetingSortColumn,
    sortDir: meetingSortDirection,
    toggleSort: (key) => {
      if (key !== meetingSortColumn) setSortBy(`${key}-asc`);
      else setSortBy(`${key}-${meetingSortDirection === 'asc' ? 'desc' : 'asc'}`);
    },
  };

  // Scheduling queue (current phase tab)
  const { sorted: sortedCurrentList, sort: queueSort } = useTableSort(getCurrentList(), {
    project: (app) => app.data?.startupTitle || app.programmeTitle,
    applicant: (app) => app.userName,
    date: (app) => app.submittedAt,
  });

  if (loading) return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
        <div className="space-y-2">
          <Skeleton className="h-9 w-72 rounded-xl" />
          <Skeleton className="h-4 w-96 rounded-md" />
        </div>
        <Skeleton className="h-12 w-36 rounded-2xl" />
      </div>

      <StatsGridSkeleton count={4} />

      <TableSkeleton rows={5} columns={4} />
    </div>
  );

  return (
    <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-700">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 sm:gap-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900">Evaluation & Review Dashboard</h1>
          <p className="text-slate-500 font-medium mt-1">Coordinate multi-phase evaluations and project selection panels.</p>
        </div>
        <div>
          <Button variant="outline" onClick={handleExportMeetings} className="rounded-2xl h-12 px-6 font-bold flex items-center gap-2 border-slate-200 shadow-sm bg-white hover:bg-slate-50">
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        </div>
      </div>

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <CardHoverEffect delay={0.05}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Scheduled Panels</span>
              <CalendarIcon className="h-4 w-4 text-primary" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={scheduledCount} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Active Review Panels</p>
          </Card>
        </CardHoverEffect>

        <CardHoverEffect delay={0.1}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Phase 1 Queue</span>
              <Users className="h-4 w-4 text-blue-500" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={phase1Apps.length} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Pending 1st Round</p>
          </Card>
        </CardHoverEffect>

        <CardHoverEffect delay={0.15}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Phase 2 & Final</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={phase2Apps.length + reviewApps.length} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Advanced Candidates</p>
          </Card>
        </CardHoverEffect>

        <CardHoverEffect delay={0.2}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Today's Agenda</span>
              {todaysCount > 0 ? (
                <LivePulseBadge label="Active" variant="warning" pulse />
              ) : (
                <Clock className="h-4 w-4 text-slate-400" />
              )}
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={todaysCount} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
              {todaysCount === 1 ? '1 Session Today' : `${todaysCount} Sessions Today`}
            </p>
          </Card>
        </CardHoverEffect>
      </div>

      {/* Sliding Pill Navigation */}
      <div className="overflow-x-auto pb-1">
        <AnimatedPillTabs
          options={meetingTabs}
          activeId={activePhase}
          onChange={(val) => {
            setActivePhase(val);
            setSelectedEvaluators([]);
          }}
          layoutId="meeting-phase-pill"
        />
      </div>

      <Tabs
        value={activePhase}
        className="w-full"
        onValueChange={(val) => {
          setActivePhase(val);
          setSelectedEvaluators([]);
        }}
      >

        {/* Phase Tabs Content */}
        {['phase1', 'phase2', 'review'].map((phase) => (
          <TabsContent key={phase} value={phase} className="mt-8">
            <div className="grid grid-cols-1 xl:grid-cols-4 gap-8">
              <div className="xl:col-span-3 space-y-6">
                <Card className="border-none shadow-sm ring-1 ring-slate-200 overflow-hidden rounded-3xl">
                  <CardHeader className="bg-slate-50/50 border-b p-8">
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="text-xl font-black text-slate-900">
                          {phase === 'phase1' ? 'Pending Phase 1 Evaluations' :
                            phase === 'phase2' ? 'Pending Phase 2 Evaluations' : 'Projects for Final Review'}
                        </CardTitle>
                        <CardDescription className="font-medium text-slate-500">
                          {phase === 'review' ? 'Final evaluation before selection for funding.' : 'Select startups to schedule their next evaluation panel.'}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="w-full overflow-x-auto">
                      <Table>
                        <TableHeader className="bg-slate-50/30">
                          <TableRow className="border-slate-100">
                            <TableHead className="w-16 py-6"></TableHead>
                            <SortableTableHead sort={queueSort} column="project" className="text-[10px] font-black uppercase tracking-widest text-slate-400 py-6">Project Title</SortableTableHead>
                            <SortableTableHead sort={queueSort} column="applicant" className="text-[10px] font-black uppercase tracking-widest text-slate-400 py-6">Applicant</SortableTableHead>
                            <SortableTableHead sort={queueSort} column="date" className="text-[10px] font-black uppercase tracking-widest text-slate-400 py-6 text-right">Submission Date</SortableTableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {sortedCurrentList.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={4} className="p-8">
                                <RichEmptyState
                                  compact
                                  badge="No Pending Items"
                                  title="No projects in this stage"
                                  description="There are currently no startup projects assigned or pending review in this evaluation phase."
                                  className="border-none bg-transparent"
                                />
                              </TableCell>
                            </TableRow>
                          ) : (
                            sortedCurrentList.map((app) => (
                              <TableRow key={app.id} className={cn("border-slate-100 hover:bg-slate-50/50 cursor-pointer", selectedApps.includes(app.id) && "bg-primary/[0.02]")} onClick={() => toggleSelect(app.id)}>
                                <TableCell className="py-6">
                                  <Checkbox checked={selectedApps.includes(app.id)} onCheckedChange={() => toggleSelect(app.id)} className="rounded-md h-5 w-5 border-slate-300" />
                                </TableCell>
                                <TableCell className="py-6 max-w-[220px] md:max-w-[320px] whitespace-normal break-words">
                                  <Link
                                    href={`/dashboard/applications/${app.id}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className={cn("font-bold text-sm break-words whitespace-normal hover:underline", selectedApps.includes(app.id) ? "text-primary" : "text-slate-900")}
                                  >
                                    {app.data?.startupTitle || app.programmeTitle}
                                  </Link>
                                  <p className="text-[10px] font-bold text-slate-400 uppercase mt-1 tracking-wider break-words whitespace-normal">{app.programmeTitle}</p>
                                </TableCell>
                                <TableCell className="py-6 max-w-[160px] whitespace-normal break-words">
                                  <Link
                                    href={`/dashboard/profile/${app.userId}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="text-xs font-black text-slate-700 hover:text-primary hover:underline transition-colors break-words whitespace-normal"
                                  >
                                    {app.userName}
                                  </Link>
                                </TableCell>
                                <TableCell className="py-6 text-right">
                                  <span className="text-[11px] font-black text-slate-500 bg-slate-100 px-3 py-1 rounded-lg">{format(app.submittedAt, 'MMM dd, yyyy')}</span>
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Sidebar Form */}
              <div className="space-y-6 h-fit sticky top-8">
                <Card className="border-none shadow-2xl ring-1 ring-slate-100 rounded-3xl overflow-hidden">
                  <CardHeader className="bg-slate-50/50 border-b p-6">
                    <CardTitle className="text-lg font-black text-slate-900">Schedule Bulk Session</CardTitle>
                    <CardDescription className="text-xs font-medium uppercase tracking-tighter">Assigning panels for {selectedApps.length} projects</CardDescription>
                  </CardHeader>
                  <CardContent className="p-6 space-y-6">
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Meeting Date</Label>
                        <Input
                          type="date"
                          value={meetingDate}
                          onChange={(e) => setMeetingDate(e.target.value)}
                          min={format(new Date(), 'yyyy-MM-dd')}
                          className="rounded-xl h-11"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Time</Label>
                        <Input type="time" value={meetingTime} onChange={(e) => setMeetingTime(e.target.value)} className="rounded-xl h-11" />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Mode</Label>
                        <div className="flex gap-2">
                          <Button variant={mode === 'Offline' ? 'default' : 'outline'} className="flex-1 rounded-xl h-11 text-xs font-bold" onClick={() => setMode('Offline')}>Offline</Button>
                          <Button variant={mode === 'Online' ? 'default' : 'outline'} className="flex-1 rounded-xl h-11 text-xs font-bold" onClick={() => setMode('Online')}>Online</Button>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            {mode === 'Online' ? 'Meeting Link' : 'Venue'}
                          </Label>
                          {mode === 'Online' && (
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={handleCreateViaGoogleMeetApi}
                                disabled={isGeneratingMeet}
                                className="h-6 px-2 text-[10px] font-bold text-primary hover:text-primary hover:bg-primary/10 rounded-lg flex items-center gap-1 transition-colors"
                                title="Auto-generate live Google Meet link using Google Meet API"
                              >
                                {isGeneratingMeet ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-primary" />
                                ) : (
                                  <Sparkles className="h-3 w-3 text-primary" />
                                )}
                                <span>Auto-Generate</span>
                              </Button>

                            </div>
                          )}
                        </div>
                        {mode === 'Online' ? (
                          <div className="relative">
                            <Video className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                            <Input
                              value={meetingLink}
                              onChange={(e) => setMeetingLink(e.target.value)}
                              placeholder="https://meet.google.com/..."
                              className="pl-10 pr-24 rounded-xl h-11 bg-slate-50 border-none focus:ring-primary/20 text-xs font-mono"
                            />

                          </div>
                        ) : (
                          <div className="relative">
                            <MapPin className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                            <Input
                              value={venue}
                              onChange={(e) => setVenue(e.target.value)}
                              placeholder="PIERC Office, BBA Building, Behind Admin Block, Parul University, Vadodara."
                              className="pl-10 rounded-xl h-11 bg-slate-50 border-none focus:ring-primary/20"
                            />
                          </div>
                        )}
                        {mode === 'Online' && (
                          <p className="text-[10px] text-slate-400">
                            Click <strong className="text-slate-600">Auto-Generate</strong> to provision a real space with Google Meet.
                          </p>
                        )}
                      </div>
                      {activePhase !== 'phase1' && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                              Evaluators / Panelists
                            </Label>
                            {selectedEvaluators.length > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold text-primary">
                                  {selectedEvaluators.length} selected
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setSelectedEvaluators([]);
                                  }}
                                  className="text-[10px] font-bold text-rose-500 hover:text-rose-700 hover:underline cursor-pointer"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                          </div>

                          <Popover>
                            <PopoverTrigger className="w-full flex items-center justify-between px-3.5 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-all text-xs font-bold text-slate-700 shadow-xs outline-none cursor-pointer">
                              <span className="truncate">
                                {selectedEvaluators.length === 0
                                  ? "Choose evaluators (select multiple)..."
                                  : selectedEvaluators.length === 1
                                    ? (allUsers[selectedEvaluators[0]]?.displayName || "1 evaluator selected")
                                    : `${selectedEvaluators.length} evaluators selected`}
                              </span>
                              <ChevronDown className="h-4 w-4 text-slate-400 shrink-0 ml-2" />
                            </PopoverTrigger>
                            <PopoverContent className="w-[300px] p-2.5 rounded-2xl shadow-2xl border border-slate-100 bg-white z-50" align="start">
                              {/* Search & Actions Header */}
                              <div className="space-y-2 mb-2">
                                <div className="relative">
                                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                                  <Input
                                    value={evaluatorSearch}
                                    onChange={(e) => setEvaluatorSearch(e.target.value)}
                                    placeholder="Search evaluators..."
                                    className="pl-8 h-8 text-xs rounded-lg bg-slate-50 border-slate-100"
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-bold px-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const allFilteredUids = evaluators
                                        .filter(ev => (ev.displayName || ev.email || '').toLowerCase().includes(evaluatorSearch.toLowerCase()))
                                        .map(ev => ev.uid);
                                      setSelectedEvaluators(Array.from(new Set([...selectedEvaluators, ...allFilteredUids])));
                                    }}
                                    className="text-primary hover:underline cursor-pointer"
                                  >
                                    Select All
                                  </button>
                                  {selectedEvaluators.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedEvaluators([])}
                                      className="text-slate-400 hover:text-rose-600 hover:underline cursor-pointer"
                                    >
                                      Clear All
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Evaluators List with checkboxes */}
                              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                                {evaluators
                                  .filter(ev => (ev.displayName || ev.email || '').toLowerCase().includes(evaluatorSearch.toLowerCase()))
                                  .map(ev => {
                                    const isSelected = selectedEvaluators.includes(ev.uid);
                                    return (
                                      <div
                                        key={ev.uid}
                                        onClick={() => {
                                          setSelectedEvaluators(prev =>
                                            prev.includes(ev.uid) ? prev.filter(id => id !== ev.uid) : [...prev, ev.uid]
                                          );
                                        }}
                                        className={cn(
                                          "flex items-center justify-between p-2 rounded-xl cursor-pointer transition-colors text-xs font-bold select-none",
                                          isSelected ? "bg-primary/10 text-primary" : "text-slate-700 hover:bg-slate-50"
                                        )}
                                      >
                                        <div className="flex items-center gap-2.5 truncate">
                                          <div className={cn(
                                            "w-4 h-4 rounded-md border flex items-center justify-center transition-all shrink-0",
                                            isSelected ? "bg-primary border-primary text-white" : "border-slate-300 bg-white"
                                          )}>
                                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                          </div>
                                          <span className="truncate">{ev.displayName || ev.email}</span>
                                        </div>
                                        <Badge variant="outline" className="text-[9px] uppercase px-1.5 py-0 font-bold border-slate-200 text-slate-400 shrink-0 ml-2">
                                          {ev.role}
                                        </Badge>
                                      </div>
                                    );
                                  })}
                                {evaluators.filter(ev => (ev.displayName || ev.email || '').toLowerCase().includes(evaluatorSearch.toLowerCase())).length === 0 && (
                                  <p className="text-xs text-slate-400 text-center py-4 italic">No evaluators found</p>
                                )}
                              </div>
                            </PopoverContent>
                          </Popover>

                          {/* Removable chips of selected evaluators */}
                          {selectedEvaluators.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1 max-h-28 overflow-y-auto">
                              {selectedEvaluators.map(uid => (
                                <span
                                  key={uid}
                                  className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200/80 text-slate-800 text-[10px] font-bold py-1 pl-2.5 pr-1.5 rounded-lg border border-slate-200 shadow-2xs transition-all"
                                >
                                  <span className="truncate max-w-[120px]">{allUsers[uid]?.displayName || uid}</span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${allUsers[uid]?.displayName || uid}`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setSelectedEvaluators(prev => prev.filter(id => id !== uid));
                                    }}
                                    className="h-4 w-4 rounded-md flex items-center justify-center hover:bg-rose-100 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer shrink-0"
                                  >
                                    <X className="w-3 h-3 pointer-events-none" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <Button onClick={handleBulkSchedule} disabled={selectedApps.length === 0} className="w-full h-14 rounded-xl font-black uppercase tracking-widest text-xs shadow-lg shadow-primary/20">
                      Schedule for Selected
                    </Button>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>
        ))}

        {/* Calendar Content */}
        <TabsContent value="calendar" className="mt-8">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <Card className="lg:col-span-2 border-none shadow-sm ring-1 ring-slate-200 rounded-3xl overflow-hidden">
              <CardHeader className="bg-slate-50/50 border-b flex flex-row items-center justify-between">
                <CardTitle className="font-black text-slate-900">{format(currentMonth, 'MMMM yyyy')}</CardTitle>
                <div className="flex space-x-2">
                  <Button variant="outline" size="icon" className="rounded-xl h-9 w-9" onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}><ChevronLeft className="h-4 w-4" /></Button>
                  <Button variant="outline" size="icon" className="rounded-xl h-9 w-9" onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="grid grid-cols-7 gap-px bg-slate-100">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                    <div key={day} className="bg-slate-50/50 p-4 text-center text-[10px] font-black uppercase tracking-widest text-slate-400 border-b border-slate-100">{day}</div>
                  ))}
                  {days.map((day, i) => {
                    const dayMeetings = meetings.filter(m => isSameDay(m.startTime, day));
                    return (
                      <div key={i} className={cn("min-h-[120px] bg-white p-3 border-b border-r border-slate-100", isSameDay(day, new Date()) && "bg-primary/[0.01]")}>
                        <span className={cn("text-xs font-black", isSameDay(day, new Date()) ? "text-primary" : "text-slate-400")}>{format(day, 'd')}</span>
                        <div className="mt-2 space-y-1">
                          {dayMeetings.map(m => (
                            <div key={m.id} className="text-[9px] p-2 bg-primary/10 text-primary rounded-lg font-bold truncate border border-primary/5">{format(m.startTime, 'HH:mm')} {m.title}</div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card className="border-none shadow-sm ring-1 ring-slate-200 rounded-3xl overflow-hidden">
                <CardHeader className="bg-slate-50/50 border-b flex flex-row items-center justify-between">
                  <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900 flex items-center">
                    <Clock className="h-4 w-4 mr-2 text-primary" /> Active Sessions
                  </CardTitle>
                  {todaysCount > 0 && (
                    <LivePulseBadge label="Live Agenda" variant="warning" pulse />
                  )}
                </CardHeader>
                <CardContent className="pt-6 space-y-4">
                  {meetings.filter(m => isSameDay(m.startTime, new Date())).length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-8 font-medium">No sessions for today.</p>
                  ) : (
                    meetings.filter(m => isSameDay(m.startTime, new Date())).map(m => (
                      <div key={m.id} className="flex items-center space-x-3 p-4 bg-slate-50 rounded-2xl border border-slate-100">
                        <div className="p-2.5 bg-white rounded-xl shadow-sm text-primary"><Clock className="h-4 w-4" /></div>
                        <div>
                          <p className="text-sm font-black text-slate-900">{m.title}</p>
                          <p className="text-[10px] text-slate-500 font-bold uppercase">{format(m.startTime, 'hh:mm a')}</p>
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* History Content */}
        <TabsContent value="history" className="mt-8">
          {/* Search, Filter, and Sort Controls */}
          <div className="flex flex-col md:flex-row gap-4 mb-6">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Search sessions by title, description, mode, location..."
                className="h-12 pl-12 rounded-2xl border-slate-100 bg-white shadow-sm focus:ring-primary/20 transition-all font-medium text-sm text-slate-800"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 shrink-0">
              <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val || 'all')}>
                <SelectTrigger className="w-full sm:w-[160px] h-12 rounded-2xl border-slate-100 bg-white text-sm font-bold text-slate-700 shadow-xs">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="Scheduled">Scheduled</SelectItem>
                  <SelectItem value="Completed">Completed</SelectItem>
                  <SelectItem value="Cancelled">Cancelled</SelectItem>
                  <SelectItem value="Absent">Absent</SelectItem>
                </SelectContent>
              </Select>

              <Select value={sortBy} onValueChange={(val) => setSortBy(val || 'date-desc')}>
                <SelectTrigger className="w-full sm:w-[170px] h-12 rounded-2xl border-slate-100 bg-white text-sm font-bold text-slate-700 shadow-xs">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="date-desc">Date (Newest)</SelectItem>
                  <SelectItem value="date-asc">Date (Oldest)</SelectItem>
                  <SelectItem value="title-asc">Title (A-Z)</SelectItem>
                  <SelectItem value="title-desc">Title (Z-A)</SelectItem>
                  <SelectItem value="applicant-asc">Applicant (A-Z)</SelectItem>
                  <SelectItem value="applicant-desc">Applicant (Z-A)</SelectItem>
                  <SelectItem value="venue-asc">Venue (A-Z)</SelectItem>
                  <SelectItem value="venue-desc">Venue (Z-A)</SelectItem>
                  <SelectItem value="pending-desc">Pending Evaluators (Most)</SelectItem>
                  <SelectItem value="pending-asc">Pending Evaluators (Fewest)</SelectItem>
                  <SelectItem value="completed-desc">Completed Evaluators (Most)</SelectItem>
                  <SelectItem value="completed-asc">Completed Evaluators (Fewest)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <Card className="border-none shadow-2xl ring-1 ring-slate-100 rounded-xl overflow-hidden bg-white">
            <CardHeader className="bg-slate-900 text-white p-8">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                  <CardTitle className="text-2xl font-black tracking-tight">Scheduled Meetings History</CardTitle>
                  <CardDescription className="text-slate-400 font-medium mt-1">A log of all past and future scheduled incubation meetings.</CardDescription>
                </div>
                <div className="flex items-center space-x-3">
                  <Select defaultValue="all">
                    <SelectTrigger className="w-40 bg-slate-800 border-slate-700 text-white rounded-xl h-11">
                      <SelectValue placeholder="All Meetings" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Meetings</SelectItem>
                      <SelectItem value="upcoming">Upcoming</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                    </SelectContent>
                  </Select>
                  {currentUser?.role !== 'user' && (
                    <Button className="bg-primary hover:bg-primary/90 text-white font-bold rounded-xl h-11 px-6 shadow-lg shadow-primary/20">
                      <Send className="h-4 w-4 mr-2" /> Remind Evaluators
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader className="bg-slate-50">
                    <TableRow className="border-slate-100">
                      <SortableTableHead sort={meetingHeaderSort} column="applicant" className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6 pl-8">Applicant</SortableTableHead>
                      <SortableTableHead sort={meetingHeaderSort} column="date" className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6">Meeting Date & Time</SortableTableHead>
                      <SortableTableHead sort={meetingHeaderSort} column="venue" className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6">Venue / Mode</SortableTableHead>
                      {currentUser?.role !== 'user' && (
                        <>
                          <SortableTableHead sort={meetingHeaderSort} column="pending" className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6">Pending Evaluators</SortableTableHead>
                          <SortableTableHead sort={meetingHeaderSort} column="completed" className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6">Completed Evaluators</SortableTableHead>
                        </>
                      )}
                      <TableHead className="text-[10px] font-black uppercase tracking-widest text-slate-500 py-6 text-right pr-8">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAndSortedMeetings.length === 0 ? (
                      <TableRow><TableCell colSpan={6} className="h-40 text-center text-slate-400 font-medium italic">No meeting history available.</TableCell></TableRow>
                    ) : (
                      filteredAndSortedMeetings.map(m => {
                        const app = applications.find(a => a.id === m.applicationId);
                        const { phaseKey, pending, completed } = getMeetingEvaluatorStatus(m);

                        return (
                          <TableRow key={m.id} className="border-slate-100 hover:bg-slate-50/50 transition-colors">
                            <TableCell className="py-8 pl-8 max-w-xs whitespace-normal break-words">
                              <Link
                                href={`/dashboard/applications/${m.applicationId}`}
                                className="font-black text-sm text-primary leading-tight uppercase tracking-tight break-words whitespace-normal hover:underline"
                              >
                                {app?.data?.startupTitle || 'Unknown Project'}
                              </Link>
                              <p className="text-[10px] font-bold text-slate-400 mt-1 uppercase break-words whitespace-normal">
                                by{' '}
                                {app ? (
                                  <Link
                                    href={`/dashboard/profile/${app.userId}`}
                                    className="hover:text-primary hover:underline transition-colors font-black text-slate-500"
                                  >
                                    {app.userName}
                                  </Link>
                                ) : (
                                  'N/A'
                                )}
                              </p>
                            </TableCell>
                            <TableCell className="py-8">
                              <p className="font-black text-slate-900 text-sm">{format(m.startTime, 'MMM dd,')}</p>
                              <p className="text-xs font-bold text-slate-500 mt-0.5">{format(m.startTime, 'yyyy @ HH:mm')}</p>
                            </TableCell>
                            <TableCell className="py-8">
                              {m.mode === 'Online' && m.link ? (
                                <a
                                  href={m.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-primary hover:underline font-black text-xs flex items-center"
                                >
                                  <Video className="h-3 w-3 mr-1" /> Join Link
                                </a>
                              ) : (
                                <p className="font-black text-slate-900 text-xs">{m.location}</p>
                              )}
                              <p className="text-[10px] font-bold text-slate-400 uppercase mt-1 tracking-widest">({m.mode})</p>
                              <Badge className={cn(
                                "mt-2 font-black text-[9px] uppercase tracking-widest px-2 py-0.5 border-none rounded-full w-fit block",
                                m.status === 'Scheduled' ? 'bg-blue-100 text-blue-700' :
                                  m.status === 'Completed' ? 'bg-emerald-100 text-emerald-700' :
                                    m.status === 'Absent' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'
                              )}>
                                {m.status}
                              </Badge>
                            </TableCell>
                            {currentUser?.role !== 'user' && (
                              <>
                                <TableCell className="py-8">
                                  {phaseKey === 'Phase_1' ? (
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">All Mentors Eligible</span>
                                  ) : pending.length === 0 ? (
                                    <span className="text-[10px] font-black text-emerald-500 uppercase tracking-widest">None</span>
                                  ) : (
                                    <div className="flex flex-col gap-1">
                                      {Array.from(new Set(pending)).map(uid => {
                                        const profile = allUsers[uid];
                                        return (
                                          <Link
                                            key={uid}
                                            href={`/dashboard/profile/${profile?.enrollmentNumber || uid}`}
                                            className="text-[11px] font-black text-slate-700 hover:text-primary transition-colors"
                                          >
                                            {profile?.displayName}
                                          </Link>
                                        );
                                      })}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="py-8">
                                  {completed.length === 0 ? (
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">None</span>
                                  ) : (
                                    <div className="flex flex-col gap-1">
                                      {completed.map(uid => (
                                        <Link key={uid} href={`/dashboard/profile/${uid}`} className="text-[11px] font-black text-emerald-600 flex items-center hover:text-primary transition-colors">
                                          <CheckCircle2 className="h-3 w-3 mr-1.5" />
                                          {allUsers[uid]?.displayName}
                                        </Link>
                                      ))}
                                    </div>
                                  )}
                                </TableCell>
                              </>
                            )}
                            <TableCell className="py-8 text-right pr-8">
                              {currentUser?.role !== 'user' ? (
                                <DropdownMenu>
                                  <DropdownMenuTrigger className="inline-flex items-center justify-center rounded-xl p-2 text-slate-400 hover:bg-slate-50 hover:text-primary transition-all outline-none h-10 w-10 cursor-pointer">
                                    <MoreVertical className="h-4 w-4" />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" className="rounded-2xl shadow-2xl border border-slate-100 p-2 bg-white min-w-[150px]">
                                    {m.status !== 'Completed' && (
                                      <DropdownMenuItem
                                        className="rounded-xl p-3 cursor-pointer hover:bg-slate-50 text-slate-700 hover:text-primary font-bold text-xs outline-none"
                                        onClick={() => openReschedule(m)}
                                      >
                                        Reschedule
                                      </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem
                                      className="rounded-xl p-3 cursor-pointer hover:bg-slate-50 text-slate-700 hover:text-primary font-bold text-xs outline-none"
                                      onClick={() => handleUpdateMeetingStatus(m, 'Absent')}
                                    >
                                      Mark as Absent
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="rounded-xl p-3 cursor-pointer hover:bg-slate-50 text-slate-700 hover:text-primary font-bold text-xs outline-none"
                                      onClick={() => handleUpdateMeetingStatus(m, 'Completed')}
                                    >
                                      Mark as Completed
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="rounded-xl p-3 cursor-pointer hover:bg-slate-50 text-slate-700 hover:text-primary font-bold text-xs outline-none"
                                      onClick={() => handleUpdateMeetingStatus(m, 'Cancelled')}
                                    >
                                      Cancel Meeting
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              ) : (
                                <Button variant="ghost" size="icon" className="rounded-xl text-slate-400 cursor-not-allowed" disabled>
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Reschedule Meeting Dialog */}
      <Dialog open={!!rescheduleMeeting} onOpenChange={(open) => { if (!open && !isRescheduling) setRescheduleMeeting(null); }}>
        <DialogContent className="rounded-xl border-none shadow-2xl bg-white max-w-md w-full p-6">
          <DialogHeader>
            <DialogTitle className="text-2xl font-black text-slate-900">Reschedule Meeting</DialogTitle>
            <DialogDescription className="text-slate-500 font-medium pt-2">
              {rescheduleMeeting?.title}
              {rescheduleMeeting && <> · currently {format(rescheduleMeeting.startTime, 'MMM dd, yyyy @ hh:mm a')}</>}.
              {' '}All attendees and the founding team will get an updated calendar invite.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">New Date</Label>
                <Input type="date" value={rescheduleDate} min={format(new Date(), 'yyyy-MM-dd')} onChange={(e) => setRescheduleDate(e.target.value)} className="h-11 rounded-xl bg-slate-50 border-none" />
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">New Time</Label>
                <Input type="time" value={rescheduleTime} onChange={(e) => setRescheduleTime(e.target.value)} className="h-11 rounded-xl bg-slate-50 border-none" />
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Mode</Label>
              <div className="flex bg-slate-100 p-1 rounded-xl">
                {(['Offline', 'Online'] as const).map(opt => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setRescheduleMode(opt)}
                    className={cn(
                      'flex-1 py-2 rounded-lg text-xs font-black transition-all',
                      rescheduleMode === opt ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                    )}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
            {rescheduleMode === 'Offline' ? (
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Venue</Label>
                <Input value={rescheduleVenue} onChange={(e) => setRescheduleVenue(e.target.value)} className="h-11 rounded-xl bg-slate-50 border-none" />
              </div>
            ) : (
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Meeting Link</Label>
                <Input value={rescheduleLink} onChange={(e) => setRescheduleLink(e.target.value)} placeholder="https://meet.google.com/..." className="h-11 rounded-xl bg-slate-50 border-none" />
              </div>
            )}
            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400">Reason (optional, included in the email)</Label>
              <Textarea value={rescheduleReason} onChange={(e) => setRescheduleReason(e.target.value)} placeholder="e.g. Panel member unavailable" className="rounded-2xl min-h-[70px] bg-slate-50 border-none p-3" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" className="rounded-xl" disabled={isRescheduling} onClick={() => setRescheduleMeeting(null)}>Cancel</Button>
            <Button className="rounded-xl font-bold" disabled={isRescheduling || !rescheduleDate || !rescheduleTime} onClick={handleRescheduleMeeting}>
              {isRescheduling && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Reschedule & Notify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
