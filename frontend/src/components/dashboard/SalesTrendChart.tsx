'use client';

import { useMemo, useState } from 'react';
import { BarChart3, Calendar, ShoppingBag, TrendingUp } from 'lucide-react';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';

export interface DailySalesPoint {
  date: string;
  orders: number;
  sales: number;
}

type Granularity = 'daily' | 'weekly' | 'monthly';

interface BucketPoint {
  key: string;
  label: string;
  orders: number;
  sales: number;
}

function getIsoWeekKey(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function aggregateSeries(points: DailySalesPoint[], granularity: Granularity): BucketPoint[] {
  if (granularity === 'daily') {
    return points.slice(-14).map((point) => ({
      key: point.date,
      label: point.date.slice(5),
      orders: point.orders,
      sales: point.sales,
    }));
  }

  const buckets = new Map<string, { orders: number; sales: number }>();
  for (const point of points) {
    const key = granularity === 'weekly' ? getIsoWeekKey(point.date) : point.date.slice(0, 7);
    const prev = buckets.get(key) ?? { orders: 0, sales: 0 };
    prev.orders += point.orders;
    prev.sales += point.sales;
    buckets.set(key, prev);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([key, totals]) => ({
      key,
      label: granularity === 'monthly' ? key : key.replace(/^\d{4}-/, ''),
      orders: totals.orders,
      sales: totals.sales,
    }));
}

/**
 * Interactive BrewDesk sales & order trend analytics chart powered by live `/reports/sales` data.
 */
export function SalesTrendChart({
  dailySales,
  canViewFinancials,
  loading,
}: {
  dailySales: DailySalesPoint[];
  canViewFinancials: boolean;
  loading: boolean;
}) {
  const fmt = useFormatCurrency();
  const [granularity, setGranularity] = useState<Granularity>('daily');
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const buckets = useMemo(() => aggregateSeries(dailySales, granularity), [dailySales, granularity]);
  const maxSales = useMemo(
    () => Math.max(1, ...buckets.map((b) => (canViewFinancials ? b.sales : b.orders))),
    [buckets, canViewFinancials],
  );
  const totalRevenue = useMemo(() => buckets.reduce((sum, b) => sum + b.sales, 0), [buckets]);
  const totalOrders = useMemo(() => buckets.reduce((sum, b) => sum + b.orders, 0), [buckets]);
  const activeBucket = buckets.find((b) => b.key === hoveredKey) ?? buckets[buckets.length - 1] ?? null;

  return (
    <section
      aria-label="Sales analytics"
      className="mt-5 overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-accent text-primary">
            <BarChart3 size={18} />
          </span>
          <div>
            <h2 className="font-semibold text-foreground">Sales &amp; Order Trends</h2>
            <p className="text-xs text-muted-foreground">
              Live revenue and order volume across the selected window
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <TrendingUp size={13} className="text-primary" />
              <strong className="font-semibold text-foreground">
                {canViewFinancials ? fmt(totalRevenue) : '—'}
              </strong>
              <span>revenue</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <ShoppingBag size={13} className="text-brand" />
              <strong className="font-semibold text-foreground">{totalOrders}</strong>
              <span>orders</span>
            </span>
          </div>

          <div
            role="group"
            aria-label="Chart granularity"
            className="flex rounded-xl border border-border bg-background/80 p-1"
          >
            {(['daily', 'weekly', 'monthly'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGranularity(mode)}
                aria-pressed={granularity === mode}
                className={`rounded-lg px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  granularity === mode
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-5">
        {loading && buckets.length === 0 ? (
          <div className="h-56 animate-pulse rounded-xl bg-muted/50" />
        ) : buckets.length === 0 ? (
          <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-background/40 text-center">
            <Calendar size={24} className="mb-2 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">No sales activity in this period</p>
            <p className="text-xs text-muted-foreground mt-1">
              Completed and active orders will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {activeBucket && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-secondary/70 px-4 py-2.5 text-xs">
                <span className="font-semibold text-foreground">Period: {activeBucket.key}</span>
                <div className="flex items-center gap-4">
                  <span className="text-muted-foreground">
                    Sales:{' '}
                    <strong className="text-foreground">
                      {canViewFinancials ? fmt(activeBucket.sales) : '—'}
                    </strong>
                  </span>
                  <span className="text-muted-foreground">
                    Orders: <strong className="text-foreground">{activeBucket.orders}</strong>
                  </span>
                </div>
              </div>
            )}

            <div className="grid h-48 items-end gap-2 pt-4" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}>
              {buckets.map((bucket) => {
                const metric = canViewFinancials ? bucket.sales : bucket.orders;
                const heightPct = Math.max(8, Math.round((metric / maxSales) * 100));
                const isSelected = activeBucket?.key === bucket.key;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    onMouseEnter={() => setHoveredKey(bucket.key)}
                    onFocus={() => setHoveredKey(bucket.key)}
                    className="group flex h-full flex-col items-center justify-end gap-1.5 text-center focus:outline-none"
                    aria-label={`${bucket.key}: ${bucket.orders} orders`}
                  >
                    <span className="text-[10px] font-medium text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus:opacity-100">
                      {bucket.orders}
                    </span>
                    <div className="flex w-full flex-1 items-end justify-center px-0.5">
                      <div
                        className={`w-full max-w-10 rounded-t-lg transition-all duration-200 ${
                          isSelected
                            ? 'bg-brand shadow-sm'
                            : 'bg-primary/75 group-hover:bg-brand/90'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="w-full truncate text-[11px] font-medium text-muted-foreground">
                      {bucket.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
