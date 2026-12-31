'use client';

import { Bell, CheckCircle2, Clock, Flame, LayoutGrid } from 'lucide-react';
import type { TrackingOrder } from './KitchenOrderTrackingPanel';
import { isKitchenItem, isTerminalItemStatus } from '@shared/order-item-status';

interface ServerTable {
  id: string;
  name?: string;
  number?: string;
  status?: string;
  activeOrder?: TrackingOrder | null;
  current_order?: TrackingOrder | null;
}

const STEPS = [
  { key: 'pending', label: 'Order Received' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
  { key: 'served', label: 'Served' },
] as const;

function stepIndexForOrder(order: TrackingOrder | null | undefined): number {
  if (!order) return -1;
  const items = (order.items ?? []).filter((i) => isKitchenItem(i) && !isTerminalItemStatus(i.status));
  if (order.status === 'served' || (items.length > 0 && items.every((i) => i.status === 'served')))
    return 3;
  if (order.status === 'ready' || items.some((i) => i.status === 'ready')) return 2;
  if (order.status === 'preparing' || items.some((i) => i.status === 'preparing')) return 1;
  return 0;
}

export function ServerOverviewBar({
  tables,
  orders = [],
  selectedTableId,
  onSelectTable,
}: {
  tables: ServerTable[];
  orders?: TrackingOrder[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
}) {
  const orderByTableId = new Map<string, TrackingOrder>();
  for (const order of orders) {
    if (order.table_id) orderByTableId.set(String(order.table_id), order);
  }

  const occupied = tables.filter((t) =>
    Boolean(orderByTableId.get(t.id) || t.activeOrder || t.current_order),
  );
  const availableCount = tables.length - occupied.length;

  let pendingCount = 0;
  let preparingCount = 0;
  let readyItemCount = 0;
  const readyTables: ServerTable[] = [];
  let servedCount = 0;

  for (const table of occupied) {
    const order = orderByTableId.get(table.id) || table.activeOrder || table.current_order;
    const liveItems = (order?.items ?? []).filter(
      (i) => isKitchenItem(i) && !isTerminalItemStatus(i.status),
    );
    readyItemCount += liveItems.filter((i) => i.status === 'ready').length;
    const idx = stepIndexForOrder(order);
    if (idx === 0) pendingCount += 1;
    else if (idx === 1) preparingCount += 1;
    else if (idx === 2) readyTables.push(table);
    else if (idx === 3) servedCount += 1;
  }

  const selectedTable = tables.find((t) => t.id === selectedTableId);
  const selectedOrder =
    (selectedTableId ? orderByTableId.get(selectedTableId) : undefined) ||
    selectedTable?.activeOrder ||
    selectedTable?.current_order;
  const currentStep = stepIndexForOrder(selectedOrder);

  return (
    <div className="mx-auto max-w-6xl px-3 pt-3 space-y-2.5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="text-[11px] font-medium text-muted-foreground">Active Orders</p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{occupied.length}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Clock size={12} className="text-amber-600" /> New / Sent
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{pendingCount}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Flame size={12} className="text-orange-600" /> Preparing
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{preparingCount}</p>
        </div>
        <div
          className={`rounded-xl border px-3 py-2 shadow-2xs ${
            readyItemCount > 0
              ? 'border-emerald-500/40 bg-emerald-500/10'
              : 'border-border bg-card'
          }`}
        >
          <p className="flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <Bell size={12} /> Ready Items
          </p>
          <p className="mt-0.5 text-lg font-bold text-emerald-800 dark:text-emerald-200">
            {readyItemCount}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <CheckCircle2 size={12} className="text-teal-600" /> Served
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">{servedCount}</p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
          <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <LayoutGrid size={12} className="text-primary" /> Tables Free / Busy
          </p>
          <p className="mt-0.5 text-lg font-bold text-foreground">
            {availableCount} / {occupied.length}
          </p>
        </div>
      </div>

      {/* Table-Based Order Overview Strip */}
      {tables.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {tables.map((table) => {
            const order = orderByTableId.get(table.id) || table.activeOrder || table.current_order;
            const liveItems = (order?.items ?? []).filter(
              (i) => isKitchenItem(i) && !isTerminalItemStatus(i.status),
            );
            const rCount = liveItems.filter((i) => i.status === 'ready').length;
            const pCount = liveItems.filter(
              (i) => i.status === 'pending' || i.status === 'preparing',
            ).length;
            const allReady = liveItems.length > 0 && rCount === liveItems.length;
            const label = !order
              ? 'No Active Order'
              : allReady
                ? 'Entire Order Ready'
                : rCount > 0
                  ? `${rCount} Ready`
                  : pCount > 0
                    ? 'Preparing'
                    : 'Served';
            return (
              <button
                key={table.id}
                type="button"
                onClick={() => onSelectTable(table.id)}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-start text-xs transition-colors ${
                  table.id === selectedTableId
                    ? 'border-brand bg-accent'
                    : rCount > 0
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-border bg-card hover:bg-muted/60'
                }`}
              >
                <span className="font-bold text-foreground">
                  {table.name || `T${table.number}`}
                </span>
                <span className="mx-1.5 text-muted-foreground">—</span>
                <span
                  className={
                    rCount > 0
                      ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                      : 'text-muted-foreground'
                  }
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {readyTables.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs"
        >
          <Bell size={14} className="text-emerald-600 shrink-0" />
          <span className="font-semibold text-emerald-800 dark:text-emerald-200">
            Ready for pickup:
          </span>
          {readyTables.map((table) => (
            <button
              key={table.id}
              type="button"
              onClick={() => onSelectTable(table.id)}
              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
            >
              {table.name || `Table ${table.number}`}
            </button>
          ))}
        </div>
      )}

      {selectedOrder && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
          <span className="text-xs font-semibold text-foreground">
            Order #{selectedOrder.order_number} Progress
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {STEPS.map((step, idx) => {
              const reached = idx <= currentStep;
              return (
                <div key={step.key} className="flex items-center gap-1.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      reached
                        ? idx === 2
                          ? 'bg-emerald-600 text-white'
                          : 'bg-brand text-white'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {step.label}
                  </span>
                  {idx < STEPS.length - 1 && (
                    <span className="text-xs text-muted-foreground">→</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
