'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AxiosInstance } from 'axios';
import toast from 'react-hot-toast';
import type { TrackingOrder } from './KitchenOrderTrackingPanel';
import type { ServerAlert } from './ServerNotificationsBanner';

export function useServerOrderTracking({
  api,
  userId,
  sendInFlightRef,
  selectedTableIdRef,
  onSelectedOrderUpdated,
  onReloadCurrentTableOrder,
}: {
  api: AxiosInstance | null;
  userId: string | undefined;
  sendInFlightRef: React.MutableRefObject<boolean>;
  selectedTableIdRef: React.MutableRefObject<string>;
  onSelectedOrderUpdated: (order: TrackingOrder) => void;
  onReloadCurrentTableOrder: () => Promise<void>;
}) {
  const [activeOrders, setActiveOrders] = useState<TrackingOrder[]>([]);
  const [servingItemId, setServingItemId] = useState<number | null>(null);
  const [serverAlerts, setServerAlerts] = useState<ServerAlert[]>([]);
  const seenReadyRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);

  const loadTrackingOrders = useCallback(async () => {
    if (!api || !userId || sendInFlightRef.current) return;
    try {
      const res = await api.get('/api/orders', {
        params: { status: 'pending,preparing,ready,served', per_page: 100 },
      });
      const fetched: TrackingOrder[] = Array.isArray(res.data?.orders) ? res.data.orders : [];
      setActiveOrders(fetched);
      const match = fetched.find((o) => String(o.table_id || '') === selectedTableIdRef.current);
      if (match) onSelectedOrderUpdated(match);

      const newAlerts: ServerAlert[] = [];
      for (const order of fetched) {
        for (const item of (order.items ?? []).filter((i) => i.status === 'ready')) {
          const key = `${item.id}:ready`;
          if (!seenReadyRef.current.has(key)) {
            seenReadyRef.current.add(key);
            if (initialLoadedRef.current) {
              const label = order.table_name
                ? `Table ${order.table_name}`
                : `Order #${order.order_number}`;
              newAlerts.push({
                id: key,
                message: `${label}: ${item.product_name} is ready.`,
                tone: 'ready',
                tableId: order.table_id,
              });
            }
          }
        }
      }
      initialLoadedRef.current = true;
      if (newAlerts.length > 0) setServerAlerts((prev) => [...newAlerts, ...prev].slice(0, 4));
    } catch {
      // Transient polling errors are ignored; manual refresh surfaces failures.
    }
  }, [api, userId, sendInFlightRef, selectedTableIdRef, onSelectedOrderUpdated]);

  useEffect(() => {
    if (!api || !userId) return;
    const initTimer = window.setTimeout(() => void loadTrackingOrders(), 0);
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadTrackingOrders();
      }
    }, 3500);
    const onFocus = () => void loadTrackingOrders();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [api, userId, loadTrackingOrders]);

  const handleMarkItemServed = useCallback(
    async (itemId: number) => {
      if (!api || servingItemId !== null) return;
      setServingItemId(itemId);
      try {
        await api.post(`/api/order-items/${itemId}/serve`);
        toast.success('Item marked as served');
        setServerAlerts((prev) => prev.filter((a) => a.id !== `${itemId}:ready`));
        await Promise.all([loadTrackingOrders(), onReloadCurrentTableOrder()]);
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Could not mark item as served';
        toast.error(msg);
      } finally {
        setServingItemId(null);
      }
    },
    [api, servingItemId, loadTrackingOrders, onReloadCurrentTableOrder],
  );

  const dismissAlert = useCallback((id: string) => {
    setServerAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return {
    activeOrders,
    servingItemId,
    serverAlerts,
    loadTrackingOrders,
    handleMarkItemServed,
    dismissAlert,
  };
}
