'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import { db } from '@/lib/firebase';
import { collection, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  ShieldCheck,
  Search,
  MoreVertical,
  UserPlus,
  ShieldAlert,
  Mail,
  Phone,
  Building,
  UserCog,
  Download
} from 'lucide-react';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { compareValues, type SortDirection, type TableSort } from '@/lib/use-table-sort';
import { toast } from 'sonner';
import { UserProfile, UserRole } from '@/types';
import { exportToCSV } from '@/lib/export';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptySearchState, RichEmptyState } from '@/components/ui/empty-state';

export default function ManageUsersPage() {
  const { user: currentUser } = useAuthStore();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sortBy, setSortBy] = useState('name-asc');

  useEffect(() => {
    if (!currentUser || currentUser.role !== 'super_admin') {
      setLoading(false);
      return;
    }

    setLoading(true);
    const usersCol = collection(db, 'users');
    const unsubscribe = onSnapshot(usersCol, (snapshot) => {
      setUsers(snapshot.docs.map(d => d.data()) as UserProfile[]);
      setLoading(false);
    }, (error) => {
      console.error('User management fetch error:', error);
      toast.error('Failed to load users. Please check permissions.');
      setLoading(false);
    });

    return () => unsubscribe();
  }, [currentUser?.uid, currentUser?.role]);

  const updateUserRole = async (uid: string, newRole: UserRole) => {
    try {
      await updateDoc(doc(db, 'users', uid), {
        role: newRole,
        updatedAt: Date.now(),
      });
      toast.success(`User role updated to ${newRole}`);
    } catch (error) {
      toast.error('Failed to update role');
    }
  };

  if (currentUser?.role !== 'super_admin') {
    return (
      <div className="h-[60vh] flex flex-col items-center justify-center space-y-4">
        <div className="p-4 bg-rose-50 rounded-full">
          <ShieldAlert className="h-12 w-12 text-rose-500" />
        </div>
        <h1 className="text-2xl font-black text-slate-900">Access Denied</h1>
        <p className="text-slate-500 font-medium">Only Super Administrators can access user management.</p>
      </div>
    );
  }

  // One sort state ("<column>-<asc|desc>") drives both the dropdown and the column headers.
  type UserSortKey = 'name' | 'email' | 'institute' | 'role' | 'date';
  const userSortAccessors: Record<UserSortKey, (u: UserProfile) => unknown> = {
    name: (u) => u.displayName,
    email: (u) => u.email,
    institute: (u) => u.institute || 'External',
    role: (u) => u.role,
    date: (u) => u.createdAt,
  };
  const [sortColumn, sortDirection] = sortBy.split('-') as [UserSortKey, SortDirection];
  const headerSort: TableSort<UserSortKey> = {
    sortKey: sortColumn,
    sortDir: sortDirection,
    toggleSort: (key) => {
      if (key !== sortColumn) setSortBy(`${key}-asc`);
      else setSortBy(`${key}-${sortDirection === 'asc' ? 'desc' : 'asc'}`);
    },
  };

  const filteredUsers = users.filter(u => {
    const name = u.displayName || '';
    const email = u.email || '';
    const searchTerm = search.toLowerCase();
    const matchesSearch = name.toLowerCase().includes(searchTerm) || email.toLowerCase().includes(searchTerm);
    const matchesRole = roleFilter === 'all' || u.role === roleFilter;
    return matchesSearch && matchesRole;
  }).sort((a, b) => {
    const get = userSortAccessors[sortColumn] ?? userSortAccessors.name;
    return compareValues(get(a), get(b), sortDirection === 'desc' ? 'desc' : 'asc');
  });

  const handleExportUsers = () => {
    const headers = [
      'Display Name',
      'Email',
      'Phone',
      'Institute',
      'Role',
      'Enrollment Number/ PUMIS ID',
      'Joined Date'
    ];
    const keys = [
      'displayName',
      'email',
      'phone',
      'institute',
      'role',
      'enrollmentNumber',
      'joinedDate'
    ];

    const dataToExport = filteredUsers.map(u => ({
      ...u,
      phone: u.contactNumber || u.phoneNumber || 'N/A',
      joinedDate: u.createdAt ? new Date(u.createdAt).toLocaleDateString() : 'N/A'
    }));

    exportToCSV(dataToExport, 'users_report.csv', headers, keys);
  };

  const roleColors: Record<UserRole, string> = {
    'super_admin': 'bg-purple-100 text-purple-700 border-purple-200',
    'admin': 'bg-blue-100 text-blue-700 border-blue-200',
    'mentor': 'bg-amber-100 text-amber-700 border-amber-200',
    'user': 'bg-slate-100 text-slate-700 border-slate-200',
  };

  return (
    <div className="space-y-8 p-2 animate-in fade-in duration-700">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center space-x-2 text-primary mb-2">
            <UserCog className="h-5 w-5" />
            <span className="text-[10px] font-black uppercase tracking-[0.2em]">Administration</span>
          </div>
          <h1 className="text-4xl font-black tracking-tight text-slate-900">User Management</h1>
          <p className="text-slate-500 font-medium mt-1">Manage platform roles and access levels for all members.</p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 w-full md:w-auto">
          <div className="relative flex-1 md:w-80">
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by name or email..."
              className="pl-10 h-11 rounded-xl bg-white border-slate-200 focus:ring-2 focus:ring-primary/20 w-full"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleExportUsers} className="flex-1 sm:flex-none h-11 rounded-xl font-bold flex items-center justify-center gap-2 border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm">
              <Download className="h-4 w-4" /> Export CSV
            </Button>
            <Button className="flex-1 sm:flex-none h-11 rounded-xl shadow-lg shadow-primary/20 font-bold flex items-center justify-center text-xs sm:text-sm">
              <UserPlus className="mr-1.5 sm:mr-2 h-4 w-4" /> Add Member
            </Button>
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <Card className="border-none shadow-sm ring-1 ring-slate-100 rounded-3xl overflow-hidden bg-slate-50/50">
        <CardContent className="p-3 sm:p-4 flex flex-col sm:flex-row gap-3 sm:gap-4">
          <div className="flex-1 hidden sm:block"></div>
          <div className="flex flex-col sm:flex-row gap-2.5 shrink-0 w-full sm:w-auto">
            <Select value={roleFilter} onValueChange={(val) => setRoleFilter(val || 'all')}>
              <SelectTrigger className="w-full sm:w-[180px] h-11 rounded-xl bg-white border-slate-200/90 text-xs font-bold text-slate-700 shadow-xs">
                <SelectValue placeholder="All Roles" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Roles</SelectItem>
                <SelectItem value="super_admin">Super Admin</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="mentor">Mentor</SelectItem>
                <SelectItem value="user">Startup Founder / User</SelectItem>
              </SelectContent>
            </Select>

            <Select value={sortBy} onValueChange={(val) => setSortBy(val || 'name-asc')}>
              <SelectTrigger className="w-full sm:w-[190px] h-11 rounded-xl bg-white border-slate-200/90 text-xs font-bold text-slate-700 shadow-xs">
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="name-asc">Sort by: Name (A-Z)</SelectItem>
                <SelectItem value="name-desc">Sort by: Name (Z-A)</SelectItem>
                <SelectItem value="email-asc">Sort by: Email (A-Z)</SelectItem>
                <SelectItem value="email-desc">Sort by: Email (Z-A)</SelectItem>
                <SelectItem value="institute-asc">Sort by: Institute (A-Z)</SelectItem>
                <SelectItem value="institute-desc">Sort by: Institute (Z-A)</SelectItem>
                <SelectItem value="role-asc">Sort by: Role (A-Z)</SelectItem>
                <SelectItem value="role-desc">Sort by: Role (Z-A)</SelectItem>
                <SelectItem value="date-desc">Sort by: Joined (Newest)</SelectItem>
                <SelectItem value="date-asc">Sort by: Joined (Oldest)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card className="border-none shadow-2xl ring-1 ring-slate-200 overflow-hidden rounded-3xl">
        <CardContent className="p-0">
          <div className="w-full overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50/50">
                <TableRow className="hover:bg-transparent border-slate-100">
                  <SortableTableHead sort={headerSort} column="name" className="py-5 font-black uppercase tracking-widest text-[10px] text-slate-400">User Profile</SortableTableHead>
                  <SortableTableHead sort={headerSort} column="email" className="py-5 font-black uppercase tracking-widest text-[10px] text-slate-400">Contact & ID</SortableTableHead>
                  <SortableTableHead sort={headerSort} column="institute" className="py-5 font-black uppercase tracking-widest text-[10px] text-slate-400">Institute</SortableTableHead>
                  <SortableTableHead sort={headerSort} column="role" className="py-5 font-black uppercase tracking-widest text-[10px] text-slate-400">Role</SortableTableHead>
                  <TableHead className="py-5 font-black uppercase tracking-widest text-[10px] text-slate-400 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <TableRow key={i} className="border-slate-100">
                      <TableCell className="py-4">
                        <div className="flex items-center space-x-3.5">
                          <Skeleton className="h-11 w-11 rounded-full shrink-0" />
                          <div className="space-y-1.5 flex-1">
                            <Skeleton className="h-4 w-32 rounded-md" />
                            <Skeleton className="h-3 w-20 rounded-md" />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-4">
                        <div className="space-y-1.5">
                          <Skeleton className="h-3.5 w-40 rounded-md" />
                          <Skeleton className="h-3 w-28 rounded-md" />
                        </div>
                      </TableCell>
                      <TableCell className="py-4">
                        <Skeleton className="h-4 w-36 rounded-md" />
                      </TableCell>
                      <TableCell className="py-4">
                        <Skeleton className="h-6 w-20 rounded-full" />
                      </TableCell>
                      <TableCell className="py-4 text-right">
                        <Skeleton className="h-8 w-8 rounded-lg ml-auto" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : filteredUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="p-8">
                      <EmptySearchState
                        query={search}
                        onReset={() => {
                          setSearch('');
                          setRoleFilter('all');
                        }}
                        className="py-12 border-none bg-transparent"
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredUsers.map((u) => (
                    <TableRow key={u.uid} className="hover:bg-slate-50/50 transition-colors border-slate-100">
                      <TableCell className="py-4">
                        <Link href={`/dashboard/profile/${u.enrollmentNumber || u.uid}`} className="flex items-center space-x-4 group">
                          <Avatar className="h-11 w-11 ring-2 ring-white shadow-sm transition-transform group-hover:scale-110">
                            <AvatarImage src={u.photoURL} />
                            <AvatarFallback className="bg-primary text-white font-black">
                              {(u.displayName || u.email || 'U')[0].toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div>
                            <p className="font-bold text-slate-900 group-hover:text-primary transition-colors">{u.displayName}</p>
                            <p className="text-xs text-slate-400 font-medium">{u.category}</p>
                          </div>
                        </Link>
                      </TableCell>
                      <TableCell className="py-4">
                        <div className="space-y-1">
                          <div className="flex items-center text-xs text-slate-500 font-medium">
                            <Mail className="h-3 w-3 mr-2" /> {u.email}
                          </div>
                          <div className="flex items-center text-xs text-slate-500 font-medium">
                            <Phone className="h-3 w-3 mr-2" /> {u.contactNumber || 'N/A'}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-4">
                        <div className="flex items-center text-xs text-slate-600 font-bold uppercase tracking-tight">
                          <Building className="h-3 w-3 mr-2 text-slate-400" />
                          {u.institute || 'External'}
                        </div>
                      </TableCell>
                      <TableCell className="py-4">
                        <Badge className={`${roleColors[u.role] || 'bg-slate-100'} border-none px-3 py-1 font-black text-[10px] uppercase tracking-widest`}>
                          {u.role.replace('_', ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-4 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger className="inline-flex items-center justify-center rounded-xl p-2 text-slate-400 hover:bg-white hover:shadow-md transition-all outline-none">
                            <MoreVertical className="h-4 w-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56 rounded-2xl shadow-2xl border-none ring-1 ring-slate-100">
                            <DropdownMenuLabel className="text-[10px] font-black uppercase tracking-widest text-slate-400 p-4 pb-2">Modify Access Level</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="p-3 cursor-pointer group" onClick={() => updateUserRole(u.uid, 'user')}>
                              <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center mr-3 group-hover:bg-primary/10 transition-colors">
                                <UserPlus className="h-4 w-4 text-slate-600 group-hover:text-primary" />
                              </div>
                              <span className="font-bold text-sm">Regular User</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem className="p-3 cursor-pointer group" onClick={() => updateUserRole(u.uid, 'mentor')}>
                              <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center mr-3 group-hover:bg-amber-100 transition-colors">
                                <Building className="h-4 w-4 text-amber-600" />
                              </div>
                              <span className="font-bold text-sm">Mentor Access</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem className="p-3 cursor-pointer group" onClick={() => updateUserRole(u.uid, 'admin')}>
                              <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center mr-3 group-hover:bg-blue-100 transition-colors">
                                <ShieldCheck className="h-4 w-4 text-blue-600" />
                              </div>
                              <span className="font-bold text-sm">Admin Access</span>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="p-3 cursor-pointer group text-rose-600" onClick={() => updateUserRole(u.uid, 'super_admin')}>
                              <div className="w-8 h-8 rounded-lg bg-rose-50 flex items-center justify-center mr-3 group-hover:bg-rose-100 transition-colors">
                                <ShieldAlert className="h-4 w-4 text-rose-600" />
                              </div>
                              <span className="font-bold text-sm">Super Admin</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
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
  );
}
