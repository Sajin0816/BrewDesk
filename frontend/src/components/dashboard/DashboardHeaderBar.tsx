'use client';

import Link from 'next/link';
import { Bell, Search } from 'lucide-react';

export function DashboardHeaderBar({
  cafeName,
  cafeLogoUrl,
  userName,
  welcomeTitle,
  subtitle,
  pendingOrders,
}: {
  cafeName: string;
  cafeLogoUrl: string | null;
  userName: string | null | undefined;
  welcomeTitle: string;
  subtitle: string;
  pendingOrders: number;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-2xl border border-border bg-card px-5 py-4 shadow-sm xl:flex-row xl:items-center xl:justify-between">
      <div className="flex items-center gap-3.5 min-w-0">
        {cafeLogoUrl ? (
          <img
            src={cafeLogoUrl}
            alt={cafeName}
            className="size-12 shrink-0 rounded-xl object-cover border border-border bg-background"
          />
        ) : (
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground text-lg font-bold shadow-xs">
            {cafeName.charAt(0).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl truncate">
              {userName ? `Welcome back, ${userName}` : welcomeTitle}
            </h1>
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">
              {cafeName}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            document.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
            )
          }
          className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-background px-3 text-xs text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Quick search"
        >
          <Search size={14} />
          <span className="hidden sm:inline">Search...</span>
        </button>
        <Link
          href="/orders"
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Pending orders notifications"
        >
          <Bell size={15} />
          {pendingOrders > 0 && (
            <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">
              {pendingOrders}
            </span>
          )}
        </Link>
        <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-2.5 py-1.5">
          <span className="flex size-6 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
            {(userName || 'O').charAt(0).toUpperCase()}
          </span>
          <span className="hidden text-xs font-medium text-foreground sm:inline">
            {userName || 'Owner'}
          </span>
        </div>
      </div>
    </div>
  );
}
