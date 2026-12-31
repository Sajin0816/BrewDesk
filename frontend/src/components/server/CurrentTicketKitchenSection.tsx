'use client';

import type { AxiosInstance } from 'axios';
import { CheckCircle2 } from 'lucide-react';
import { Ltr } from '@/components/layout/Ltr';
import { formatItemHeading } from '@/lib/printer/item-heading';
import { ServerAppReprintButton } from '@/components/orders/CompanionTicketReprint';
import { kitchenBadgeClass, kitchenStatusText } from './KitchenOrderTrackingPanel';

interface TicketItem {
  id: number;
  product_name: string;
  quantity: number;
  status: string;
  special_instructions?: string | null;
  variant_selection?: unknown;
}

export function CurrentTicketKitchenSection({
  orderId,
  items,
  api,
  canReprint,
  servingItemId,
  onMarkItemServed,
}: {
  orderId: number;
  items: TicketItem[];
  api: AxiosInstance | null;
  canReprint: boolean;
  servingItemId: number | null;
  onMarkItemServed: (itemId: number) => void;
}) {
  if (!items || items.length === 0) return null;
  const readyCount = items.filter((i) => i.status === 'ready').length;
  const allReady = readyCount === items.length;

  return (
    <div className="mt-4 border-t border-border pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Kitchen Progress</p>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            allReady
              ? 'bg-emerald-600 text-white'
              : readyCount > 0
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-muted text-muted-foreground'
          }`}
        >
          {allReady ? 'Entire Order Ready' : `${readyCount} of ${items.length} items ready`}
        </span>
      </div>
      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 text-sm"
          >
            <div className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground">
                <Ltr>{item.quantity}</Ltr> ×{' '}
                {formatItemHeading(item.product_name, item.variant_selection)}
              </span>
              {item.special_instructions && (
                <span className="block truncate text-[11px] italic text-muted-foreground">
                  {item.special_instructions}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${kitchenBadgeClass(item.status)}`}
              >
                {kitchenStatusText(item.status)}
              </span>
              {item.status === 'ready' && (
                <button
                  type="button"
                  disabled={servingItemId === item.id}
                  onClick={() => onMarkItemServed(item.id)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 size={11} />
                  Serve
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {api && canReprint && <ServerAppReprintButton key={orderId} client={api} orderId={orderId} />}
    </div>
  );
}
