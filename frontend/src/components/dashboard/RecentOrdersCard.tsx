'use client';

import Link from 'next/link';
import { ArrowRight, ClipboardList } from 'lucide-react';
import { useTranslations, type AppConfig } from 'use-intl';
import { Ltr } from '@/components/layout/Ltr';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useFormatDate } from '@/hooks/useFormatDate';
import { ORDER_STATUS_LABEL_KEYS } from '@/lib/i18n-enums';

type OrdersKey = keyof AppConfig['Messages']['orders'];

export interface DashboardRecentOrder {
  id: number;
  order_number: string;
  status: string;
  payment_status?: string | null;
  total: number;
  customer_name: string | null;
  table_name: string | null;
  created_at: string;
  items?: Array<{ id: number; product_name: string; quantity: number }>;
}

const orderStatusBadge: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  preparing: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  ready: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  served: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300',
  completed: 'bg-muted text-muted-foreground',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
};

export function RecentOrdersCard({
  orders,
  title,
}: {
  orders: DashboardRecentOrder[];
  title: string;
}) {
  const t = useTranslations('dashboard');
  const tOrders = useTranslations('orders');
  const fmt = useFormatCurrency();
  const { formatDateTime } = useFormatDate();

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:col-span-2">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
            <ClipboardList size={16} />
          </span>
          <h2 className="font-semibold text-foreground">{title}</h2>
        </div>
        <Link
          href="/orders"
          className="flex items-center gap-1 text-xs text-brand hover:text-brand-hover font-medium"
        >
          {t('viewAll')} <ArrowRight size={12} className="rtl-flip" />
        </Link>
      </div>

      {orders.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center px-6 py-10 text-center">
          <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <ClipboardList size={23} />
          </span>
          <p className="text-sm font-medium text-foreground">{t('noOrdersYet')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                <th className="px-4 py-2.5 text-start">Order #</th>
                <th className="px-4 py-2.5 text-start">Items</th>
                <th className="px-4 py-2.5 text-start">Table</th>
                <th className="px-4 py-2.5 text-start">Date &amp; Time</th>
                <th className="px-4 py-2.5 text-end">Total</th>
                <th className="px-4 py-2.5 text-start">Payment</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orders.map((order) => {
                const itemsSummary =
                  order.items && order.items.length > 0
                    ? order.items
                        .slice(0, 2)
                        .map((i) => `${i.quantity}x ${i.product_name}`)
                        .join(', ') + (order.items.length > 2 ? ` +${order.items.length - 2}` : '')
                    : order.customer_name || t('walkIn');
                const statusKey = (ORDER_STATUS_LABEL_KEYS as Record<string, OrdersKey | undefined>)[
                  order.status
                ];
                const statusLabel = statusKey ? tOrders(statusKey) : order.status;
                const paymentLabel = order.payment_status || (order.status === 'completed' ? 'paid' : 'pending');

                return (
                  <tr key={order.id} className="transition-colors hover:bg-muted/40">
                    <td className="px-4 py-3 font-semibold text-foreground whitespace-nowrap">
                      #<Ltr>{order.order_number}</Ltr>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground max-w-56 truncate">
                      {itemsSummary}
                    </td>
                    <td className="px-4 py-3 text-foreground whitespace-nowrap">
                      {order.table_name || t('walkIn')}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {formatDateTime(order.created_at)}
                    </td>
                    <td className="px-4 py-3 text-end font-semibold text-foreground whitespace-nowrap">
                      {fmt(Number(order.total))}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium capitalize text-secondary-foreground">
                        {paymentLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          orderStatusBadge[order.status] || 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <Link
                        href="/orders"
                        className="text-xs font-medium text-brand hover:text-brand-hover"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
