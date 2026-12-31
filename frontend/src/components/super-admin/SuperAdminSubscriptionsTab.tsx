'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2, CreditCard, Layers } from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';

interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  monthly_price_cents: number;
  annual_price_cents: number;
  max_tables: number | null;
  max_staff: number | null;
  is_active: number;
}

interface OnboardingPayment {
  id: string;
  cafe_id: string;
  cafe_name: string;
  owner_name: string | null;
  owner_email: string | null;
  amount: number;
  status: 'pending' | 'paid' | 'cancelled';
  reference_id: string | null;
  paid_at: string | null;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function SuperAdminSubscriptionsTab({
  payments,
  paymentSummary,
  cafes,
  onMarkPaid,
  onRefresh,
  busy,
}: {
  payments: OnboardingPayment[];
  paymentSummary: { paid_cafes: number; pending_payments: number; total_revenue_inr: number } | null;
  cafes: Array<{ id: string; name: string }>;
  onMarkPaid: (paymentId: string) => void;
  onRefresh: () => Promise<void>;
  busy: boolean;
}) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [selectedCafeId, setSelectedCafeId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [assigning, setAssigning] = useState(false);

  useEffect(() => {
    api
      .get('/super-admin/plans')
      .then((res) => setPlans(Array.isArray(res.data?.plans) ? res.data.plans : []))
      .catch(() => {});
  }, []);

  const assignPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCafeId || !selectedPlanId) return;
    setAssigning(true);
    try {
      await api.post(`/super-admin/cafes/${selectedCafeId}/subscription`, {
        action: 'assign',
        plan_id: selectedPlanId,
        billing_cycle: 'monthly',
      });
      toast.success('Subscription plan assigned');
      await onRefresh();
    } catch {
      toast.error('Failed to assign subscription plan');
    } finally {
      setAssigning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Subscription Plans */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers size={18} className="text-brand" />
            <h2 className="font-semibold text-foreground">SaaS Subscription Plans</h2>
          </div>
          <span className="text-xs text-muted-foreground">{plans.length} configured plans</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {plans.map((plan) => (
            <div key={plan.id} className="rounded-xl border border-border bg-background/60 p-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">{plan.name}</span>
                <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold uppercase text-primary">
                  {plan.code}
                </span>
              </div>
              <p className="text-sm font-bold text-foreground">
                {formatInr(Math.round(plan.monthly_price_cents / 100))} / mo
              </p>
              <p className="text-xs text-muted-foreground">
                Max tables: {plan.max_tables ?? 'Unlimited'} · Max staff: {plan.max_staff ?? 'Unlimited'}
              </p>
            </div>
          ))}
        </div>

        {plans.length > 0 && cafes.length > 0 && (
          <form onSubmit={assignPlan} className="flex flex-wrap items-end gap-2 pt-2 border-t border-border">
            <select
              value={selectedCafeId}
              onChange={(e) => setSelectedCafeId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs"
              required
            >
              <option value="">Select cafe...</option>
              {cafes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs"
              required
            >
              <option value="">Select plan...</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" disabled={assigning}>
              {assigning ? 'Assigning...' : 'Assign Plan'}
            </Button>
          </form>
        )}
      </div>

      {/* Onboarding Payments */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <CreditCard size={17} className="text-primary" />
            <h2 className="font-semibold text-foreground">Onboarding Fee Records</h2>
          </div>
          {paymentSummary && (
            <div className="flex gap-3 text-xs text-muted-foreground">
              <span>Paid: <strong className="text-foreground">{paymentSummary.paid_cafes}</strong></span>
              <span>Pending: <strong className="text-foreground">{paymentSummary.pending_payments}</strong></span>
              <span>Revenue: <strong className="text-foreground">{formatInr(paymentSummary.total_revenue_inr)}</strong></span>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start">Cafe</th>
                <th className="px-4 py-2.5 text-start">Owner</th>
                <th className="px-4 py-2.5 text-start">Amount</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-medium">{p.cafe_name}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{p.owner_email || p.owner_name || '—'}</td>
                  <td className="px-4 py-3 font-semibold">{formatInr(p.amount)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium capitalize">
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    {p.status === 'pending' && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => onMarkPaid(p.id)}>
                        <CheckCircle2 size={13} className="me-1" /> Mark Paid
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
