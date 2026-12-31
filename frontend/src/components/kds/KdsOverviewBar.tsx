'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Boxes, CheckCircle2, Clock, Flame, UtensilsCrossed } from 'lucide-react';
import type { KdsOrder } from '@/hooks/useKdsConnection';

const DELAY_THRESHOLD_MS = 15 * 60 * 1000;

export function KdsOverviewBar({
  orders,
  canViewInventory,
  showInventory,
  onToggleInventory,
}: {
  orders: KdsOrder[];
  canViewInventory: boolean;
  showInventory: boolean;
  onToggleInventory: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  let newOrders = 0;
  let preparingOrders = 0;
  let readyOrders = 0;
  let delayedOrders = 0;
  let pendingItems = 0;

  for (const order of orders) {
    const items = order.items ?? [];
    const hasPending = items.some((i) => i.status === 'pending');
    const hasPreparing = items.some((i) => i.status === 'preparing');
    const allReady = items.length > 0 && items.every((i) => i.status === 'ready');

    if (allReady) readyOrders += 1;
    else if (hasPreparing) preparingOrders += 1;
    else if (hasPending) newOrders += 1;

    for (const item of items) {
      if (item.status === 'pending' || item.status === 'preparing') {
        pendingItems += Number(item.quantity || 1);
      }
    }

    const createdMs = Date.parse(order.created_at);
    if (!allReady && Number.isFinite(createdMs) && nowMs - createdMs > DELAY_THRESHOLD_MS) {
      delayedOrders += 1;
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2.5">
      <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Clock size={12} className="text-amber-600" /> New Orders
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{newOrders}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Flame size={12} className="text-orange-600" /> Preparing
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{preparingOrders}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <CheckCircle2 size={12} className="text-emerald-600" /> Ready
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{readyOrders}</p>
        </div>
        <div
          className={`rounded-xl border px-3 py-2 shadow-2xs ${
            delayedOrders > 0 ? 'border-red-500/40 bg-red-500/10' : 'border-border bg-card'
          }`}
        >
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <AlertCircle size={12} className={delayedOrders > 0 ? 'text-red-600' : 'text-muted-foreground'} />{' '}
            Delayed (&gt;15m)
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{delayedOrders}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <UtensilsCrossed size={12} className="text-brand" /> Pending Items
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{pendingItems}</p>
        </div>
      </div>

      {canViewInventory && (
        <button
          type="button"
          onClick={onToggleInventory}
          aria-pressed={showInventory}
          className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
            showInventory
              ? 'border-brand bg-brand text-white'
              : 'border-border bg-card text-foreground hover:bg-muted'
          }`}
        >
          <Boxes size={15} />
          Inventory Alerts
        </button>
      )}
    </div>
  );
}
