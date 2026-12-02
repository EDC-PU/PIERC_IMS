'use client';

import { useState, useEffect } from 'react';
import { collection, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { UserProfile, UserRole } from '@/types';
import RoleGuard from '@/components/auth/RoleGuard';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '@/components/ui/select';
import { toast } from 'sonner';
import { Shield, ShieldAlert, UserCog } from 'lucide-react';
import { SortableTableHead } from '@/components/ui/sortable-table-head';
import { useTableSort } from '@/lib/use-table-sort';

export default function AdminSettingsPage() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const usersCol = collection(db, 'users');
    const unsubscribe = onSnapshot(usersCol, (snapshot) => {
      setUsers(snapshot.docs.map(d => d.data()) as UserProfile[]);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const changeRole = async (uid: string, newRole: UserRole) => {
    try {
      await updateDoc(doc(db, 'users', uid), { role: newRole });
      toast.success(`Role updated to ${newRole}`);
    } catch (error) {
      toast.error('Failed to update role');
    }
  };

  const { sorted: sortedUsers, sort } = useTableSort(users, {
    name: (u) => u.displayName,
    email: (u) => u.email,
    role: (u) => u.role,
    joined: (u) => u.createdAt,
  });

  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'super_admin': return <Badge className="bg-red-600"><ShieldAlert className="w-3 h-3 mr-1" /> Super Admin</Badge>;
      case 'admin': return <Badge className="bg-blue-600"><Shield className="w-3 h-3 mr-1" /> Manager</Badge>;
      case 'mentor': return <Badge className="bg-purple-600">Mentor</Badge>;
      default: return <Badge variant="outline">User</Badge>;
    }
  };

  return (
    <RoleGuard allowedRoles={['super_admin']} fallbackMessage="Only Super Administrators can access System Administration.">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">System Administration</h1>
          <p className="text-slate-500">Manage user roles and system-wide permissions.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>User Management</CardTitle>
            <CardDescription>Assign roles and manage access for all registered users.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableTableHead sort={sort} column="name">User</SortableTableHead>
                  <SortableTableHead sort={sort} column="email">Email</SortableTableHead>
                  <SortableTableHead sort={sort} column="role">Current Role</SortableTableHead>
                  <SortableTableHead sort={sort} column="joined">Joined</SortableTableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={5} className="text-center">Loading users...</TableCell></TableRow>
                ) : (
                  sortedUsers.map((u) => (
                    <TableRow key={u.uid}>
                      <TableCell>
                        <div className="flex items-center space-x-3">
                          <Avatar className="h-8 w-8">
                            <AvatarImage src={u.photoURL} alt={u.displayName} />
                            <AvatarFallback>{u.displayName?.[0] || 'U'}</AvatarFallback>
                          </Avatar>
                          <span className="font-medium">{u.displayName}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono">{u.email}</TableCell>
                      <TableCell>{getRoleBadge(u.role)}</TableCell>
                      <TableCell className="text-xs text-slate-500">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Select onValueChange={(val) => changeRole(u.uid, val as UserRole)} value={u.role}>
                          <SelectTrigger className="w-[130px] h-8 ml-auto">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="user">User</SelectItem>
                            <SelectItem value="mentor">Mentor</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                            <SelectItem value="super_admin">Super Admin</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </RoleGuard>
  );
}
