'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { AxiosInstance } from 'axios';
import { AlertTriangle, Boxes, CheckCircle2, XCircle } from 'lucide-react';

interface KitchenSupply {
  id: string;
  name: string;
  base_unit: string;
  stock_quantity: number;
  low_stock_threshold: number | null;
  is_low_stock?: number;
}

export function KdsInventoryPanel({
  client,
  apiPrefix,
  canManageInventory,
}: {
  client: AxiosInstance;
  apiPrefix: string;
  canManageInventory: boolean;
}) {
  const [supplies, setSupplies] = useState<KitchenSupply[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    client
      .get(`${apiPrefix}/supplies`)
      .then((res) => {
        if (!active) return;
        setSupplies(Array.isArray(res.data?.supplies) ? res.data.supplies : []);
        setError(false);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, apiPrefix]);

  const outOfStock = supplies.filter((s) => Number(s.stock_quantity) <= 0);
  const lowStock = supplies.filter(
    (s) =>
      Number(s.stock_quantity) > 0 &&
      (s.is_low_stock === 1 ||
        (s.low_stock_threshold != null && Number(s.stock_quantity) <= Number(s.low_stock_threshold))),
  );
  const available = supplies.filter(
    (s) => !outOfStock.includes(s) && !lowStock.includes(s),
  );

  return (
    <div className="mb-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Boxes size={17} className="text-brand" />
          <h2 className="text-sm font-semibold text-foreground">Kitchen Ingredient Stock</h2>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            {outOfStock.length} Out · {lowStock.length} Low
          </span>
        </div>
        {canManageInventory && (
          <Link href="/inventory" className="text-xs font-medium text-brand hover:underline">
            Manage Inventory
          </Link>
        )}
      </div>

      {loading ? (
        <div className="h-16 animate-pulse rounded-xl bg-muted/50" />
      ) : error ? (
        <p className="text-xs text-muted-foreground">Unable to load ingredient stock.</p>
      ) : supplies.length === 0 ? (
        <p className="text-xs text-muted-foreground">No tracked ingredients configured yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[...outOfStock, ...lowStock, ...available].slice(0, 12).map((item) => {
            const isOut = Number(item.stock_quantity) <= 0;
            const isLow = !isOut && lowStock.includes(item);
            return (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  isOut
                    ? 'border-red-500/35 bg-red-500/10'
                    : isLow
                      ? 'border-amber-500/35 bg-amber-500/10'
                      : 'border-border bg-background/60'
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{item.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {item.stock_quantity} {item.base_unit}
                  </p>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isOut
                      ? 'bg-red-600 text-white'
                      : isLow
                        ? 'bg-amber-600 text-white'
                        : 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {isOut ? (
                    <>
                      <XCircle size={11} /> Out of Stock
                    </>
                  ) : isLow ? (
                    <>
                      <AlertTriangle size={11} /> Low Stock
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={11} /> Available
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
