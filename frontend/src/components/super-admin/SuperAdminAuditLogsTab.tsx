'use client';

import { useMemo, useState } from 'react';
import { ScrollText, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';

export interface PlatformAuditRow {
  id: string;
  actor_id?: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  action: string;
  cafe_name: string | null;
  details_json: string | null;
  created_at: string;
}

export function SuperAdminAuditLogsTab({ activity }: { activity: PlatformAuditRow[] }) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return activity;
    return activity.filter(
      (row) =>
        row.action.toLowerCase().includes(q) ||
        (row.cafe_name ?? '').toLowerCase().includes(q) ||
        (row.actor_email ?? row.actor_name ?? '').toLowerCase().includes(q),
    );
  }, [activity, query]);

  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          <ScrollText size={18} className="text-brand" />
          <h2 className="font-semibold text-foreground">Platform Audit Logs</h2>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter action, cafe, actor..."
            className="h-8 ps-8 text-xs"
          />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-start">
          <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 text-start">Action</th>
              <th className="px-4 py-2.5 text-start">Actor</th>
              <th className="px-4 py-2.5 text-start">Affected Cafe</th>
              <th className="px-4 py-2.5 text-start">Timestamp</th>
              <th className="px-4 py-2.5 text-start">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 font-medium text-foreground">{item.action}</td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {item.actor_name || item.actor_email || item.actor_id || 'System'}
                </td>
                <td className="px-4 py-3 text-xs text-foreground">{item.cafe_name || 'Platform'}</td>
                <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                  {new Date(item.created_at).toLocaleString()}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground max-w-xs truncate">
                  {item.details_json || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
