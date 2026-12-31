'use client';

import { Bell, X } from 'lucide-react';

export interface ServerAlert {
  id: string;
  message: string;
  tone: 'ready' | 'delayed';
  tableId?: string | null;
}

export function ServerNotificationsBanner({
  alerts,
  onDismiss,
  onSelectTable,
}: {
  alerts: ServerAlert[];
  onDismiss: (id: string) => void;
  onSelectTable: (tableId: string) => void;
}) {
  if (alerts.length === 0) return null;

  return (
    <div className="mx-auto max-w-6xl px-3 pt-2.5 space-y-1.5" aria-live="polite">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-2xs ${
            alert.tone === 'ready'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Bell size={14} className="shrink-0" />
            <span className="font-medium truncate">{alert.message}</span>
            {alert.tableId && (
              <button
                type="button"
                onClick={() => onSelectTable(alert.tableId!)}
                className="shrink-0 rounded-md bg-background/80 px-2 py-0.5 text-[11px] font-semibold text-foreground hover:bg-background"
              >
                Open Table
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(alert.id)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded-md p-1 hover:bg-background/50"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
