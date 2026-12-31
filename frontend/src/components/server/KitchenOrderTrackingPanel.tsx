'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle2, Clock, Flame, UtensilsCrossed } from 'lucide-react';
import { Ltr } from '@/components/layout/Ltr';
import { formatItemHeading } from '@/lib/printer/item-heading';
import { deriveOrderStatusFromItems, isKitchenItem, isTerminalItemStatus } from '@shared/order-item-status';
import { useFormatDate } from '@/hooks/useFormatDate';

export interface TrackingOrderItem {
  id: number;
  product_name: string;
  quantity: number;
  status: string;
  requires_kitchen?: number | null;
  special_instructions?: string | null;
  variant_selection?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface TrackingOrder {
  id: number;
  order_number: string;
  table_id?: string | null;
  table_name?: string | null;
  status: string;
  notes?: string | null;
  created_at?: string | null;
  cooking_started_at?: string | null;
  ready_at?: string | null;
  served_at?: string | null;
  items?: TrackingOrderItem[];
}

type TrackingTab = 'all' | 'pending' | 'preparing' | 'ready' | 'served';

function elapsedLabel(isoOrSql: string | null | undefined, nowMs: number): string {
  if (!isoOrSql) return '';
  const normalized = isoOrSql.includes('T') ? isoOrSql : `${isoOrSql.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return '';
  const mins = Math.max(0, Math.floor((nowMs - ms) / 60000));
  if (mins < 1) return '<1m ago';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

export function kitchenBadgeClass(status: string): string {
  if (status === 'ready')
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
  if (status === 'preparing')
    return 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300';
  if (status === 'served' || status === 'completed')
    return 'bg-muted text-muted-foreground';
  return 'bg-secondary text-secondary-foreground';
}

export function kitchenStatusText(status: string): string {
  if (status === 'ready') return 'Ready';
  if (status === 'preparing') return 'Preparing';
  if (status === 'served' || status === 'completed') return 'Served';
  return 'New';
}

function serverStatusText(status: string): string {
  if (status === 'ready') return 'Not Served';
  if (status === 'served' || status === 'completed') return 'Served';
  return 'Waiting';
}

export function KitchenOrderTrackingPanel({
  orders,
  servingItemId,
  onMarkItemServed,
  onSelectTable,
}: {
  orders: TrackingOrder[];
  servingItemId: number | null;
  onMarkItemServed: (itemId: number) => void;
  onSelectTable: (tableId: string) => void;
}) {
  const { formatDateTime } = useFormatDate();
  const [activeTab, setActiveTab] = useState<TrackingTab>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const enrichedOrders = useMemo(() => {
    return orders.map((order) => {
      const liveItems = (order.items ?? []).filter(
        (item) => isKitchenItem(item) && !isTerminalItemStatus(item.status) && Number(item.quantity) > 0,
      );
      const derived = deriveOrderStatusFromItems(liveItems) ?? (order.status as TrackingTab);
      const readyItems = liveItems.filter((i) => i.status === 'ready');
      const servedItems = liveItems.filter((i) => i.status === 'served' || i.status === 'completed');
      return { order, liveItems, derived, readyItems, servedItems };
    });
  }, [orders]);

  const readyQueue = useMemo(() => {
    const rows: Array<{ order: TrackingOrder; item: TrackingOrderItem }> = [];
    for (const entry of enrichedOrders) {
      for (const item of entry.readyItems) {
        rows.push({ order: entry.order, item });
      }
    }
    return rows;
  }, [enrichedOrders]);

  const tabCounts = useMemo(() => {
    const counts = { all: enrichedOrders.length, pending: 0, preparing: 0, ready: 0, served: 0 };
    for (const entry of enrichedOrders) {
      if (entry.readyItems.length > 0 || entry.derived === 'ready') counts.ready += 1;
      if (entry.derived === 'pending') counts.pending += 1;
      else if (entry.derived === 'preparing') counts.preparing += 1;
      else if (entry.derived === 'served') counts.served += 1;
    }
    return counts;
  }, [enrichedOrders]);

  const filteredOrders = useMemo(() => {
    if (activeTab === 'all') return enrichedOrders;
    if (activeTab === 'ready') {
      return enrichedOrders.filter((e) => e.readyItems.length > 0 || e.derived === 'ready');
    }
    return enrichedOrders.filter((e) => e.derived === activeTab);
  }, [activeTab, enrichedOrders]);

  const tabs: Array<{ id: TrackingTab; label: string; count: number }> = [
    { id: 'all', label: 'All Orders', count: tabCounts.all },
    { id: 'pending', label: 'New Orders', count: tabCounts.pending },
    { id: 'preparing', label: 'Preparing', count: tabCounts.preparing },
    { id: 'ready', label: 'Ready to Serve', count: tabCounts.ready },
    { id: 'served', label: 'Served', count: tabCounts.served },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-3 pb-20 lg:pb-6">
      {/* Prominent Ready to Serve Queue */}
      <section
        aria-label="Ready to Serve"
        className="overflow-hidden rounded-2xl border border-emerald-500/35 bg-card shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-emerald-500/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Bell size={18} className="text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-base font-semibold text-foreground">Ready to Serve</h2>
            <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold text-white">
              {readyQueue.length}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Deliver ready items immediately without waiting for the rest of the order.
          </p>
        </div>

        {readyQueue.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            No items are waiting for pickup right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 lg:grid-cols-3">
            {readyQueue.map(({ order, item }) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-500/30 bg-background/70 p-3.5 shadow-2xs"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                      {order.table_name ? `Table ${order.table_name}` : 'Takeaway'}
                    </span>
                    <span className="text-xs font-semibold text-muted-foreground">
                      Order #<Ltr>{order.order_number}</Ltr>
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-foreground">
                    <Ltr>{item.quantity}</Ltr> × {formatItemHeading(item.product_name, item.variant_selection)}
                  </p>
                  {item.special_instructions && (
                    <p className="text-xs italic text-muted-foreground">
                      Note: {item.special_instructions}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      Ready
                    </span>
                    {item.updated_at && (
                      <span>
                        {formatDateTime(item.updated_at)} ({elapsedLabel(item.updated_at, nowMs)})
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={servingItemId === item.id}
                  onClick={() => onMarkItemServed(item.id)}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                  <CheckCircle2 size={14} />
                  {servingItemId === item.id ? 'Updating...' : 'Mark as Served'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Kitchen Order Tracking Tabs & Item-Level Table */}
      <section className="rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5">
          <div className="flex items-center gap-2">
            <UtensilsCrossed size={18} className="text-brand" />
            <h2 className="text-base font-semibold text-foreground">Kitchen Order Tracking</h2>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Kitchen Order Tracking">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-secondary text-secondary-foreground hover:bg-accent'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-background text-foreground'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-muted-foreground">
            No orders in this tracking stage.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredOrders.map(({ order, liveItems, readyItems }) => {
              const allReady = liveItems.length > 0 && readyItems.length === liveItems.length;
              const partiallyReady = readyItems.length > 0 && readyItems.length < liveItems.length;
              return (
                <div key={order.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">
                        Order #<Ltr>{order.order_number}</Ltr>
                      </span>
                      {order.table_id ? (
                        <button
                          type="button"
                          onClick={() => onSelectTable(order.table_id!)}
                          className="rounded-lg bg-accent px-2.5 py-0.5 text-xs font-semibold text-primary hover:underline"
                        >
                          Table {order.table_name || order.table_id}
                        </button>
                      ) : (
                        <span className="rounded-lg bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {order.table_name || 'Takeaway'}
                        </span>
                      )}
                      {allReady && (
                        <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Entire Order Ready
                        </span>
                      )}
                      {partiallyReady && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Partially Ready — {readyItems.length} of {liveItems.length} items ready
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      {order.created_at && (
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} /> Received {formatDateTime(order.created_at)}
                        </span>
                      )}
                      {order.cooking_started_at && (
                        <span className="inline-flex items-center gap-1">
                          <Flame size={12} className="text-orange-600" /> Prep {formatDateTime(order.cooking_started_at)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full text-start text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                          <th className="px-3 py-2 text-start">Item</th>
                          <th className="px-3 py-2 text-end">Qty</th>
                          <th className="px-3 py-2 text-start">Kitchen Status</th>
                          <th className="px-3 py-2 text-start">Server Status</th>
                          <th className="px-3 py-2 text-end">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {liveItems.map((item) => (
                          <tr key={item.id} className="hover:bg-muted/30">
                            <td className="px-3 py-2 font-medium text-foreground">
                              {formatItemHeading(item.product_name, item.variant_selection)}
                              {item.special_instructions && (
                                <span className="block text-[11px] italic text-muted-foreground">
                                  {item.special_instructions}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-end font-semibold text-foreground">
                              {item.quantity}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${kitchenBadgeClass(item.status)}`}
                              >
                                {kitchenStatusText(item.status)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {serverStatusText(item.status)}
                            </td>
                            <td className="px-3 py-2 text-end">
                              {item.status === 'ready' ? (
                                <button
                                  type="button"
                                  disabled={servingItemId === item.id}
                                  onClick={() => onMarkItemServed(item.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <CheckCircle2 size={12} />
                                  Mark as Served
                                </button>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
