'use client';

import { BarChart3, PieChart, TrendingUp } from 'lucide-react';

export function SuperAdminAnalyticsCharts({
  cafes,
  subscriptions,
  growth,
}: {
  cafes: { total: number; active: number; suspended: number; inactive: number; pending: number };
  subscriptions?: { active: number; trial: number; past_due: number; cancelled: number; total: number };
  growth?: Array<{ month: string; count: number }>;
}) {
  const maxGrowth = Math.max(1, ...(growth ?? []).map((g) => g.count));
  const totalCafes = Math.max(1, cafes.total);
  const subTotal = Math.max(1, subscriptions?.total ?? 0);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      {/* Cafe Growth Over Time */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm lg:col-span-2">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp size={17} className="text-brand" />
            <h3 className="font-semibold text-foreground">Cafe Registration Growth</h3>
          </div>
          <span className="text-xs text-muted-foreground">Monthly new cafes</span>
        </div>

        {!growth || growth.length === 0 ? (
          <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
            No cafe registration history yet.
          </div>
        ) : (
          <div
            className="grid h-44 items-end gap-2 pt-4"
            style={{ gridTemplateColumns: `repeat(${growth.length}, minmax(0, 1fr))` }}
          >
            {growth.map((point) => {
              const pct = Math.max(10, Math.round((point.count / maxGrowth) * 100));
              return (
                <div key={point.month} className="flex h-full flex-col items-center justify-end gap-1.5">
                  <span className="text-[11px] font-semibold text-foreground">{point.count}</span>
                  <div className="flex w-full flex-1 items-end justify-center px-1">
                    <div
                      className="w-full max-w-10 rounded-t-lg bg-brand/85 transition-all"
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-muted-foreground">{point.month.slice(2)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Status & Subscription Distribution */}
      <div className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div>
          <div className="mb-3 flex items-center gap-2">
            <PieChart size={16} className="text-primary" />
            <h3 className="font-semibold text-foreground text-sm">Cafe Status Breakdown</h3>
          </div>
          <div className="space-y-2 text-xs">
            {[
              { label: 'Active', count: cafes.active, bar: 'bg-emerald-600' },
              { label: 'Suspended', count: cafes.suspended, bar: 'bg-red-600' },
              { label: 'Inactive', count: cafes.inactive, bar: 'bg-muted-foreground' },
              { label: 'Pending', count: cafes.pending, bar: 'bg-amber-600' },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{row.label}</span>
                  <span className="font-semibold text-foreground">{row.count}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full ${row.bar}`}
                    style={{ width: `${Math.round((row.count / totalCafes) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <div className="mb-2 flex items-center gap-2">
            <BarChart3 size={16} className="text-brand" />
            <h3 className="font-semibold text-foreground text-sm">Subscriptions</h3>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-secondary/70 p-2">
              <span className="text-muted-foreground">Active</span>
              <p className="font-bold text-foreground">{subscriptions?.active ?? 0}</p>
            </div>
            <div className="rounded-xl bg-secondary/70 p-2">
              <span className="text-muted-foreground">Trial</span>
              <p className="font-bold text-foreground">{subscriptions?.trial ?? 0}</p>
            </div>
            <div className="rounded-xl bg-secondary/70 p-2">
              <span className="text-muted-foreground">Past Due</span>
              <p className="font-bold text-foreground">{subscriptions?.past_due ?? 0}</p>
            </div>
            <div className="rounded-xl bg-secondary/70 p-2">
              <span className="text-muted-foreground">Total ({subTotal === 1 && (subscriptions?.total ?? 0) === 0 ? 0 : subscriptions?.total})</span>
              <p className="font-bold text-foreground">{subscriptions?.cancelled ?? 0} cancelled</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
