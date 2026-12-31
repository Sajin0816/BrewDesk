'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  Flame,
  Grid3X3,
  IndianRupee,
  Package,
  QrCode,
  Settings,
  ShoppingBag,
  Tag,
} from 'lucide-react';
import api from '@/lib/api';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useAuthStore } from '@/store/auth';
import { cn } from '@/lib/utils';

interface CafeAnalyticsResponse {
  orders: {
    total: number;
    today: number;
    revenue: number;
    by_status: {
      pending: number;
      preparing: number;
      ready: number;
      completed: number;
    };
  };
  counts: {
    menu_items: number;
    categories: number;
    tables: number;
    active_qr_codes: number;
    pending_qr_orders: number;
  };
  recent_orders: {
    id: string;
    order_number: string;
    table_number: string | null;
    status: string;
    total: number;
    created_at: string;
  }[];
}

export function QrPlatformOverview() {
  const formatCurrency = useFormatCurrency();
  const currentTenant = useAuthStore((s) => s.currentTenant) as
    | (Record<string, unknown> & { slug?: string; business_name?: string })
    | null;
  const [data, setData] = useState<CafeAnalyticsResponse | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get('/cafe/analytics')
      .then((res) => {
        if (active) setData(res.data as CafeAnalyticsResponse);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const menuUrl =
    currentTenant?.slug && currentTenant.slug !== 'local'
      ? `${origin}/menu/${currentTenant.slug}`
      : `${origin}/menu`;

  const todayStats = [
    {
      label: "Today's Orders",
      value: data?.orders.today ?? '—',
      icon: ShoppingBag,
      href: '/orders',
      highlight: false,
    },
    {
      label: "Today's Revenue",
      value: data ? formatCurrency(data.orders.revenue) : '—',
      icon: IndianRupee,
      href: '/my-reports',
      highlight: true,
    },
    {
      label: 'Pending Orders',
      value: data?.orders.by_status.pending ?? '—',
      icon: Clock,
      href: '/orders',
      highlight: (data?.orders.by_status.pending ?? 0) > 0,
    },
    {
      label: 'Preparing',
      value: data?.orders.by_status.preparing ?? '—',
      icon: Flame,
      href: '/orders',
      highlight: false,
    },
    {
      label: 'Completed',
      value: data?.orders.by_status.completed ?? '—',
      icon: CheckCircle2,
      href: '/orders',
      highlight: false,
    },
    {
      label: 'Menu Items',
      value: data?.counts.menu_items ?? '—',
      icon: Package,
      href: '/products',
      highlight: false,
    },
  ];

  const quickActions = [
    { label: 'Manage Menu', href: '/products', icon: Package },
    { label: 'View Orders', href: '/orders', icon: ClipboardList },
    { label: 'Update Prices', href: '/products', icon: Tag },
    { label: 'Manage Tables', href: '/tables', icon: Grid3X3 },
    { label: 'View QR Codes', href: '/qr-codes', icon: QrCode },
    { label: 'Cafe Settings', href: '/cafe-branding', icon: Settings },
  ];

  return (
    <section className="mb-6 space-y-5">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            {currentTenant?.business_name || 'Your Cafe'} — Today&apos;s Overview
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Manage your menu, prices, table QR codes, and incoming customer orders in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/products"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-brand-hover"
          >
            <Package className="size-4" />
            <span>Manage Menu</span>
          </Link>
          <button
            type="button"
            onClick={() => window.open(menuUrl, '_blank', 'noopener,noreferrer')}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-brand-light hover:text-brand"
          >
            <ExternalLink className="size-4" />
            <span>Open Public Menu</span>
          </button>
        </div>
      </div>

      {/* Pending QR Order Alert */}
      {(data?.counts.pending_qr_orders ?? 0) > 0 && (
        <Link
          href="/channel-orders"
          className="flex items-center justify-between rounded-2xl border border-brand/30 bg-brand-light px-4 py-3 text-sm font-semibold text-brand transition-colors hover:bg-brand/15"
        >
          <span className="inline-flex items-center gap-2">
            <ShoppingBag className="size-4" />
            <span>
              {data?.counts.pending_qr_orders} new customer QR order(s) waiting for your review
            </span>
          </span>
          <ArrowRight className="size-4 rtl-flip" />
        </Link>
      )}

      {/* Today's Stats Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {todayStats.map((stat) => (
          <Link
            key={stat.label}
            href={stat.href}
            className="group rounded-2xl border border-border bg-card p-4 shadow-xs transition-all hover:border-brand/50"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">{stat.label}</p>
              <stat.icon className={cn('size-4', stat.highlight ? 'text-brand' : 'text-muted-foreground')} />
            </div>
            <p
              className={cn(
                'mt-2 text-xl font-bold tabular-nums',
                stat.highlight ? 'text-brand' : 'text-foreground',
              )}
            >
              {stat.value}
            </p>
          </Link>
        ))}
      </div>

      {/* Quick Actions + Recent Orders */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <h3 className="text-base font-bold text-foreground">Quick Actions</h3>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {quickActions.map((action) => (
              <Link
                key={action.label}
                href={action.href}
                className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border/70 bg-background/60 p-4 text-center text-xs font-semibold text-foreground transition-all hover:border-brand/50 hover:bg-brand-light hover:text-brand"
              >
                <action.icon className="size-5 text-brand" />
                <span>{action.label}</span>
              </Link>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-foreground">Recent Orders</h3>
            <Link href="/orders" className="text-xs font-semibold text-brand hover:underline">
              View All
            </Link>
          </div>
          {!data || data.recent_orders.length === 0 ? (
            <p className="mt-6 text-center text-xs text-muted-foreground">
              No orders yet today. Orders placed from your QR menu will appear here.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-border/60">
              {data.recent_orders.slice(0, 5).map((order) => (
                <div key={order.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <p className="font-semibold text-foreground">
                      #{order.order_number}
                      {order.table_number ? ` · ${order.table_number}` : ''}
                    </p>
                    <p className="text-xs capitalize text-muted-foreground">{order.status}</p>
                  </div>
                  <span className="font-bold tabular-nums text-foreground">
                    {formatCurrency(order.total)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
