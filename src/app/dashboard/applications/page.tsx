'use client';

import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthStore } from '@/store/authStore';
import { Application } from '@/types';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { format } from 'date-fns';
import { Eye, Clock, CheckCircle2, XCircle, Search, Rocket, Calendar, Download } from 'lucide-react';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { useTableSort } from '@/lib/use-table-sort';
import { Input } from '@/components/ui/input';
import Link from 'next/link';
import { exportToCSV } from '@/lib/export';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { AnimatedNumber, AnimatedPillTabs, CardHoverEffect } from '@/components/ui/animated';
import { Skeleton, StatsGridSkeleton, TableSkeleton } from '@/components/ui/skeleton';
import { RichEmptyState, EmptySearchState } from '@/components/ui/empty-state';

export default function ApplicationsPage() {
  const { user } = useAuthStore();
  const router = useRouter();
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatusTab, setSelectedStatusTab] = useState('All');
  const statusTabs = ['All', 'Under Review', 'Selected', 'Incubated', 'Revisions', 'Rejected'];
  const [dateRangeOption, setDateRangeOption] = useState('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Mentors do not have access to the applications list
  useEffect(() => {
    if (user && user.role === 'mentor') {
      router.replace('/dashboard');
    }
  }, [user, router]);

  useEffect(() => {
    if (!user) return;
    if (user.role === 'mentor') return;

    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const appsCol = collection(db, 'applications');
    const appsQuery = isAdmin
      ? appsCol
      : query(appsCol, where('userId', '==', user.uid));

    const unsubscribe = onSnapshot(appsQuery, (snapshot) => {
      const fetchedApps = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as Application[];
      setApplications(fetchedApps.sort((a, b) => b.submittedAt - a.submittedAt));
      setLoading(false);
    }, (err) => {
      console.error('Applications load error:', err);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [user]);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Submitted': return <Badge variant="outline" className="text-slate-600 border-slate-200 bg-slate-50">Applied (Phase 1)</Badge>;
      case 'Revision Needed': return <Badge variant="outline" className="text-amber-600 border-amber-200 bg-amber-50">Revision Needed</Badge>;
      case 'Revision Submitted': return <Badge variant="outline" className="text-blue-500 border-blue-200 bg-blue-50/50">Revision Submitted</Badge>;
      case 'Under Review': return <Badge variant="outline" className="text-blue-600 border-blue-200 bg-blue-50">Under Review</Badge>;
      case 'Phase 1 Evaluation': return <Badge variant="outline" className="text-orange-600 border-orange-200 bg-orange-50">Phase 1 Evaluation</Badge>;
      case 'Phase 1 Selected': return <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50 font-bold">Phase 1 Accepted</Badge>;
      case 'Phase 1 Rejected': return <Badge variant="outline" className="text-red-500 border-red-200 bg-red-50/30">Phase 1 Rejected</Badge>;
      case 'Phase 2 Evaluation': return <Badge variant="outline" className="text-purple-600 border-purple-200 bg-purple-50">Phase 2 Evaluation</Badge>;
      case 'Phase 2 Selected': return <Badge variant="outline" className="text-green-700 border-green-300 bg-green-50 font-bold">Phase 2 Accepted</Badge>;
      case 'Phase 2 Rejected': return <Badge variant="outline" className="text-red-600 border-red-200 bg-red-50/30">Phase 2 Rejected</Badge>;
      case 'Funding Committee Review': return <Badge variant="outline" className="text-cyan-600 border-cyan-200 bg-cyan-50">Funding Review</Badge>;
      case 'Funding Approved': return <Badge variant="outline" className="text-emerald-700 border-emerald-300 bg-emerald-100/50 font-black">Funding Approved</Badge>;
      case 'Cohort Selected': return <Badge variant="outline" className="text-primary border-primary/20 bg-primary/5 font-black">Cohort Selected</Badge>;
      case 'Incubated': return <Badge variant="default" className="bg-green-600 hover:bg-green-700 text-white font-black">Incubated</Badge>;
      case 'On Hold': return <Badge variant="outline" className="text-slate-500 border-slate-300 bg-slate-100">On Hold</Badge>;
      case 'Shortlisted': return <Badge variant="outline" className="text-teal-600 border-teal-200 bg-teal-50 font-bold">Shortlisted</Badge>;
      case 'Rejected': return <Badge variant="destructive">Rejected</Badge>;
      default: return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';

  const filteredApplications = applications.filter(app => {
    const query = searchQuery.toLowerCase();
    const startupName = (app.data?.startupTitle || '').toLowerCase();
    const applicantName = (app.userName || '').toLowerCase();
    const email = (app.userEmail || '').toLowerCase();

    // Check team members
    const teamMembers = app.data?.teamMembers || [];
    const matchesTeam = Array.isArray(teamMembers) && teamMembers.some((m: any) =>
      (m.name || '').toLowerCase().includes(query) ||
      (m.email || '').toLowerCase().includes(query)
    );

    const matchesSearch = startupName.includes(query) ||
      applicantName.includes(query) ||
      email.includes(query) ||
      matchesTeam;

    if (!matchesSearch) return false;

    // Date Filtering Logic
    const now = new Date();
    if (dateRangeOption === 'today') {
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      return app.submittedAt >= todayStart;
    }

    if (dateRangeOption === 'week') {
      const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
      return app.submittedAt >= sevenDaysAgo;
    }

    if (dateRangeOption === 'month') {
      const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
      return app.submittedAt >= thirtyDaysAgo;
    }

    if (dateRangeOption === 'three_months') {
      const ninetyDaysAgo = now.getTime() - 90 * 24 * 60 * 60 * 1000;
      return app.submittedAt >= ninetyDaysAgo;
    }

    if (dateRangeOption === 'custom') {
      if (customStartDate) {
        const startTimestamp = new Date(customStartDate).getTime();
        if (app.submittedAt < startTimestamp) return false;
      }
      if (customEndDate) {
        const endDateObj = new Date(customEndDate);
        endDateObj.setHours(23, 59, 59, 999);
        const endTimestamp = endDateObj.getTime();
        if (app.submittedAt > endTimestamp) return false;
      }
    }

    // Status Tab Filtering
    if (selectedStatusTab === 'Under Review') {
      const isUnderReview = ['Submitted', 'Under Review', 'Phase 1 Evaluation', 'Phase 2 Evaluation', 'Funding Committee Review', 'Shortlisted'].includes(app.status);
      if (!isUnderReview) return false;
    } else if (selectedStatusTab === 'Selected') {
      const isSelected = ['Phase 1 Selected', 'Phase 2 Selected', 'Cohort Selected', 'Funding Approved'].includes(app.status);
      if (!isSelected) return false;
    } else if (selectedStatusTab === 'Incubated') {
      if (app.status !== 'Incubated') return false;
    } else if (selectedStatusTab === 'Revisions') {
      const isRevision = ['Revision Needed', 'Revision Submitted'].includes(app.status);
      if (!isRevision) return false;
    } else if (selectedStatusTab === 'Rejected') {
      const isRejected = ['Phase 1 Rejected', 'Phase 2 Rejected', 'Rejected'].includes(app.status);
      if (!isRejected) return false;
    }

    return true;
  });

  const { sorted: sortedApplications, sort } = useTableSort(filteredApplications, {
    project: (app) => app.data?.startupTitle || app.programmeTitle,
    name: (app) => app.userName,
    email: (app) => app.userEmail,
    phone: (app) => app.userContact,
    institute: (app) => app.userInstitute,
    timeline: (app) => app.submittedAt,
    status: (app) => app.status,
  });

  const totalSubmissions = applications.length;
  const underReviewCount = applications.filter(a => ['Submitted', 'Under Review', 'Phase 1 Evaluation', 'Phase 2 Evaluation', 'Funding Committee Review', 'Shortlisted'].includes(a.status)).length;
  const selectedOrIncubatedCount = applications.filter(a => ['Phase 1 Selected', 'Phase 2 Selected', 'Cohort Selected', 'Incubated', 'Funding Approved'].includes(a.status)).length;

  const handleExportApplications = () => {
    const headers = [
      'Application ID',
      'Startup Title',
      'Applicant Name',
      'Applicant Email',
      'Programme Title',
      'Sector',
      'Status',
      'Submitted Date'
    ];
    const keys = [
      'id',
      'data.startupTitle',
      'userName',
      'userEmail',
      'programmeTitle',
      'data.sector',
      'status',
      'submittedAt'
    ];

    const dataToExport = sortedApplications.map(app => ({
      ...app,
      submittedAt: app.submittedAt ? format(new Date(app.submittedAt), 'yyyy-MM-dd HH:mm:ss') : 'N/A'
    }));

    exportToCSV(dataToExport, 'applications_report.csv', headers, keys);
  };

  if (loading) {
    return (
      <div className="space-y-8 animate-in fade-in duration-500">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-48 rounded-xl" />
            <Skeleton className="h-4 w-72 rounded-md" />
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-11 w-32 rounded-xl" />
            <Skeleton className="h-11 w-32 rounded-xl" />
          </div>
        </div>

        <StatsGridSkeleton count={3} />

        <div className="flex flex-col sm:flex-row items-center gap-4">
          <Skeleton className="h-11 w-full sm:w-80 rounded-xl" />
          <Skeleton className="h-11 w-full sm:w-48 rounded-xl" />
          <Skeleton className="h-11 w-full sm:w-44 rounded-xl" />
        </div>

        <TableSkeleton rows={6} columns={7} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold">{isAdmin ? 'All Applications' : 'My Applications'}</h1>
          <p className="text-slate-500">{isAdmin ? 'Review and manage all programme submissions.' : 'Track the status of your programme applications.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <Button variant="outline" onClick={handleExportApplications} className="rounded-xl font-bold flex items-center gap-2 border-slate-200">
            <Download className="h-4 w-4" /> Export CSV
          </Button>
          {!isAdmin && (
            <Link
              href="/dashboard/programmes"
              style={{ backgroundColor: '#d40924', color: '#ffffff' }}
              className="font-bold shadow-lg shadow-red-200/50 rounded-xl h-11 px-6 flex items-center justify-center transition-all hover:opacity-90"
            >
              Apply Now
            </Link>
          )}
        </div>
      </div>

      {/* Overview Stat Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <CardHoverEffect delay={0.05}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Total Pipeline</span>
              <Rocket className="h-4 w-4 text-primary" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={totalSubmissions} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Total Submissions</p>
          </Card>
        </CardHoverEffect>

        <CardHoverEffect delay={0.1}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Under Review</span>
              <Clock className="h-4 w-4 text-orange-500" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={underReviewCount} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">In Evaluation Stages</p>
          </Card>
        </CardHoverEffect>

        <CardHoverEffect delay={0.15}>
          <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl bg-white p-6 h-full">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected & Incubated</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="text-3xl font-black text-slate-900 mt-2">
              <AnimatedNumber value={selectedOrIncubatedCount} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Accepted Startups</p>
          </Card>
        </CardHoverEffect>
      </div>

      {/* Sliding Pill Status Tabs */}
      <div className="overflow-x-auto pb-1">
        <AnimatedPillTabs
          tabs={statusTabs}
          activeTab={selectedStatusTab}
          onChange={setSelectedStatusTab}
          layoutId="app-status-tabs"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search by startup, applicant, team members, or email..."
            className="pl-12 rounded-2xl h-14 border-slate-200 bg-white shadow-sm focus:ring-primary/10 transition-all text-sm font-medium"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="relative">
          <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 z-10 pointer-events-none" />
          <Select value={dateRangeOption} onValueChange={(val) => setDateRangeOption(val || 'all')}>
            <SelectTrigger className="w-full h-14 pl-12 rounded-2xl border-slate-200 bg-white shadow-sm font-bold text-sm text-slate-700 focus:ring-primary/10">
              <SelectValue placeholder="Filter by Date" />
            </SelectTrigger>
            <SelectContent className="rounded-2xl shadow-xl border-none ring-1 ring-slate-100 bg-white p-1">
              <SelectItem value="all" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">All Dates</SelectItem>
              <SelectItem value="today" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">Today</SelectItem>
              <SelectItem value="week" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">This Week</SelectItem>
              <SelectItem value="month" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">This Month</SelectItem>
              <SelectItem value="three_months" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">Last 3 Months</SelectItem>
              <SelectItem value="custom" className="cursor-pointer hover:bg-slate-50 font-bold rounded-xl py-2 px-3">Custom Range...</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {dateRangeOption === 'custom' && (
        <div className="bg-slate-50/50 p-6 rounded-xl border border-slate-200/60 flex flex-wrap items-center gap-6 animate-in slide-in-from-top-2 duration-300">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-black tracking-widest text-slate-400">Start Date:</span>
            <input
              type="date"
              className="rounded-xl h-11 border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-black tracking-widest text-slate-400">End Date:</span>
            <input
              type="date"
              className="rounded-xl h-11 border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-lg text-[10px] font-black tracking-widest text-slate-500 hover:bg-slate-100 ml-auto h-9"
            onClick={() => {
              setCustomStartDate('');
              setCustomEndDate('');
            }}
          >
            Clear Dates
          </Button>
        </div>
      )}

      {applications.length === 0 ? (
        <RichEmptyState
          icon={<Rocket className="h-8 w-8 text-primary" />}
          badge="Zero Applications"
          title="No Applications Submitted Yet"
          description={
            isAdmin
              ? 'No startup applications have been submitted to the portal yet. Submissions from incubation and seed cohorts will appear here.'
              : 'You have not submitted any applications yet. Select one of our active incubation cohorts or grant tracks to kickstart your journey.'
          }
          primaryAction={
            !isAdmin
              ? {
                label: "Apply to Programme",
                href: "/dashboard/programmes",
                icon: <Rocket className="h-4 w-4" />,
              }
              : undefined
          }
          className="my-8"
        />
      ) : filteredApplications.length === 0 ? (
        <EmptySearchState
          query={searchQuery}
          onReset={() => {
            setSearchQuery('');
            setSelectedStatusTab('All');
            setDateRangeOption('all');
            setCustomStartDate('');
            setCustomEndDate('');
          }}
          className="my-8"
        />
      ) : (
        <Card className="border-none shadow-sm ring-1 ring-slate-200 rounded-xl overflow-hidden">
          <div className="w-full overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50/50">
                <TableRow className="border-slate-100">
                  <SortableTableHead sort={sort} column="project" className="py-6 px-8 text-[10px] font-black tracking-widest text-slate-500">Innovation / Project</SortableTableHead>
                  <SortableTableHead sort={sort} column="name" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Name</SortableTableHead>
                  <SortableTableHead sort={sort} column="email" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Email</SortableTableHead>
                  <SortableTableHead sort={sort} column="phone" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Phone</SortableTableHead>
                  <SortableTableHead sort={sort} column="institute" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Institute</SortableTableHead>
                  <SortableTableHead sort={sort} column="timeline" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Timeline</SortableTableHead>
                  <SortableTableHead sort={sort} column="status" className="py-6 text-[10px] font-black tracking-widest text-slate-500">Status</SortableTableHead>
                  <TableHead className="py-6 text-right pr-8 text-[10px] font-black tracking-widest text-slate-500">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedApplications.map((app) => (
                  <TableRow key={app.id} className="border-slate-50 hover:bg-slate-50/30 transition-all duration-300">
                    <TableCell className="py-6 px-8 max-w-[220px] md:max-w-[320px] whitespace-normal break-words">
                      <div className="flex items-center gap-4">
                        <div className="h-10 w-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-500 group-hover:bg-primary group-hover:text-white transition-colors">
                          <Rocket className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="font-black text-slate-900 leading-tight tracking-tight break-words whitespace-normal">{app.data?.startupTitle || app.programmeTitle}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-6 font-black text-slate-900 text-xs tracking-tight whitespace-nowrap">{app.userName}</TableCell>
                    <TableCell className="py-6 text-[10px] text-slate-500 font-bold tracking-widest break-all whitespace-normal">{app.userEmail}</TableCell>
                    <TableCell className="py-6 text-xs text-slate-600 font-bold tracking-tight whitespace-nowrap">{app.userContact || 'N/A'}</TableCell>
                    <TableCell className="py-6 text-xs text-slate-600 font-bold tracking-tight whitespace-nowrap">{app.userInstitute || 'N/A'}</TableCell>
                    <TableCell className="py-6">
                      <div className="flex flex-col">
                        <span className="text-xs font-black text-slate-700 tracking-tight">{format(app.submittedAt, 'MMM dd, yyyy')}</span>
                        <span className="text-[10px] font-bold text-slate-400 mt-0.5 tracking-widest">Submitted</span>
                      </div>
                    </TableCell>
                    <TableCell className="py-6">{getStatusBadge(app.status)}</TableCell>
                    <TableCell className="text-right pr-8 py-6">
                      <Button variant="outline" size="sm" asChild className="rounded-xl font-bold h-9 border-primary/10 text-primary hover:bg-primary hover:text-white transition-all">
                        <Link href={`/dashboard/applications/${app.id}`}>
                          <Eye className="mr-2 h-4 w-4" /> View Details
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}
