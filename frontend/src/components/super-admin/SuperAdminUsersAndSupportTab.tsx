'use client';

import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, Users } from 'lucide-react';
import api from '@/lib/api';

interface PlatformUser {
  id: string;
  email: string;
  name: string;
  role: string;
  is_active: number;
  created_at: string;
}

interface SupportAccessEntry {
  id: string;
  cafe_id: string;
  cafe_name?: string;
  reason: string;
  scope: string;
  status: string;
  expires_at?: string | null;
  created_at: string;
}

export function SuperAdminUsersAndSupportTab({ mode }: { mode: 'users' | 'support' }) {
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [requests, setRequests] = useState<SupportAccessEntry[]>([]);
  const [grants, setGrants] = useState<SupportAccessEntry[]>([]);

  useEffect(() => {
    if (mode === 'users') {
      api
        .get('/super-admin/users')
        .then((res) => setUsers(Array.isArray(res.data?.users) ? res.data.users : []))
        .catch(() => {});
    } else {
      api
        .get('/super-admin/support-access')
        .then((res) => {
          setRequests(Array.isArray(res.data?.requests) ? res.data.requests : []);
          setGrants(Array.isArray(res.data?.grants) ? res.data.grants : []);
        })
        .catch(() => {});
    }
  }, [mode]);

  if (mode === 'users') {
    return (
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <Users size={18} className="text-brand" />
          <h2 className="font-semibold text-foreground">Platform Admin Accounts</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start">Name</th>
                <th className="px-4 py-2.5 text-start">Email</th>
                <th className="px-4 py-2.5 text-start">Role</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-start">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3 font-medium">{u.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">{u.email}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-primary">
                      <ShieldCheck size={12} /> Super Admin
                    </span>
                  </td>
                  <td className="px-4 py-3">{u.is_active ? 'Active' : 'Inactive'}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {new Date(u.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <KeyRound size={18} className="text-brand" />
          <h2 className="font-semibold text-foreground">Owner-Approved Support Access Requests</h2>
        </div>
        {requests.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No support access requests yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium text-foreground">
                    {r.cafe_name || r.cafe_id} · <span className="text-xs text-muted-foreground">{r.scope}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{r.reason}</p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 font-semibold capitalize">
                    {r.status}
                  </span>
                  <span className="text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {grants.length > 0 && (
        <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
          <div className="border-b border-border px-5 py-3.5 font-semibold text-sm">
            Active &amp; Historical Access Grants
          </div>
          <div className="divide-y divide-border">
            {grants.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                <span className="font-medium text-foreground">{g.cafe_name || g.cafe_id}</span>
                <span className="text-muted-foreground">
                  Status: <strong>{g.status}</strong> {g.expires_at ? `· Expires ${new Date(g.expires_at).toLocaleString()}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
