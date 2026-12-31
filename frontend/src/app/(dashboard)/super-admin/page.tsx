'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  Activity,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  KeyRound,
  Loader2,
  PauseCircle,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { APP_BRANDING } from '@shared/branding';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/store/auth';
import { Button } from '@/components/ui/button';
import { SuperAdminAnalyticsCharts } from '@/components/super-admin/SuperAdminAnalyticsCharts';
import {
  SuperAdminCafeDetailModal,
  type CafeDetailSummary,
} from '@/components/super-admin/SuperAdminCafeDetailModal';
import { SuperAdminSubscriptionsTab } from '@/components/super-admin/SuperAdminSubscriptionsTab';
import { SuperAdminUsersAndSupportTab } from '@/components/super-admin/SuperAdminUsersAndSupportTab';
import {
  SuperAdminAuditLogsTab,
  type PlatformAuditRow,
} from '@/components/super-admin/SuperAdminAuditLogsTab';

type Tab = 'overview' | 'cafes' | 'subscriptions' | 'users' | 'support' | 'activity' | 'settings';

type OverviewData = {
  cafes: { total: number; active: number; suspended: number; inactive: number; pending: number };
  users?: { total: number; active: number };
  orders?: { total: number };
  subscriptions?: { active: number; trial: number; past_due: number; cancelled: number; total: number };
  growth?: Array<{ month: string; count: number }>;
  payments: {
    standard_fee_inr: number;
    paid_count: number;
    pending_count: number;
    total_revenue_inr: number;
  };
  recent_cafes: {
    id: string;
    slug: string;
    name: string;
    location: string | null;
    status: string;
    payment_status: string | null;
    created_at: string;
  }[];
  recent_activity: PlatformAuditRow[];
};

type CafeItem = CafeDetailSummary & {
  payment_id: string | null;
  payment_status: string | null;
  currency?: string;
};

type PaymentItem = {
  id: string;
  cafe_id: string;
  cafe_name: string;
  owner_name: string | null;
  owner_email: string | null;
  amount: number;
  status: 'pending' | 'paid' | 'cancelled';
  reference_id: string | null;
  notes: string | null;
  paid_at: string | null;
};

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  pending: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  suspended: 'bg-red-500/10 text-red-700 dark:text-red-300',
  inactive: 'bg-muted text-muted-foreground',
  paid: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  cancelled: 'bg-muted text-muted-foreground',
};

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export default function SuperAdminPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const currentTenant = useAuthStore((s) => s.currentTenant) as
    | (Record<string, unknown> & { is_super_admin?: boolean })
    | null;
  const isSuperAdmin = Boolean(currentTenant?.is_super_admin);

  const requestedTab = searchParams.get('tab') as Tab | null;
  const validTabs: readonly Tab[] = [
    'overview',
    'cafes',
    'subscriptions',
    'users',
    'support',
    'activity',
    'settings',
  ];
  const tab: Tab = requestedTab && validTabs.includes(requestedTab) ? requestedTab : 'overview';
  const setTab = (next: Tab) =>
    router.replace(next === 'overview' ? '/super-admin' : `/super-admin?tab=${next}`);
  const [selectedCafe, setSelectedCafe] = useState<CafeItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [cafes, setCafes] = useState<CafeItem[]>([]);
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [paymentSummary, setPaymentSummary] = useState<{
    paid_cafes: number;
    pending_payments: number;
    total_revenue_inr: number;
  } | null>(null);
  const [activity, setActivity] = useState<PlatformAuditRow[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [demoResult, setDemoResult] = useState<{
    cafe: { slug: string; name: string };
    owner_email: string;
    initial_password: string | null;
    tables: { id: string; number: string; token: string }[];
  } | null>(null);

  const [newCafe, setNewCafe] = useState({
    name: '',
    location: '',
    owner_name: '',
    owner_email: '',
    owner_password: '',
    initial_tables: '5',
    payment_status: 'paid',
    status: 'active',
  });

  const refreshAll = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const [ovRes, cafesRes, payRes, actRes, setRes] = await Promise.all([
        api.get('/super-admin/overview'),
        api.get('/super-admin/cafes'),
        api.get('/super-admin/payments'),
        api.get('/super-admin/activity'),
        api.get('/super-admin/settings'),
      ]);
      setOverview(ovRes.data as OverviewData);
      setCafes((cafesRes.data?.cafes ?? []) as CafeItem[]);
      setPayments((payRes.data?.payments ?? []) as PaymentItem[]);
      setPaymentSummary(payRes.data?.summary ?? null);
      setActivity(actRes.data?.activity ?? []);
      setSettings(setRes.data?.settings ?? {});
    } catch {
      toast.error('Failed to load Super Admin data');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    let active = true;
    Promise.all([
      api.get('/super-admin/overview'),
      api.get('/super-admin/cafes'),
      api.get('/super-admin/payments'),
      api.get('/super-admin/activity'),
      api.get('/super-admin/settings'),
    ])
      .then(([ovRes, cafesRes, payRes, actRes, setRes]) => {
        if (!active) return;
        setOverview(ovRes.data as OverviewData);
        setCafes((cafesRes.data?.cafes ?? []) as CafeItem[]);
        setPayments((payRes.data?.payments ?? []) as PaymentItem[]);
        setPaymentSummary(payRes.data?.summary ?? null);
        setActivity(actRes.data?.activity ?? []);
        setSettings(setRes.data?.settings ?? {});
      })
      .catch(() => {
        if (active) toast.error('Failed to load Super Admin data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin]);

  if (!isSuperAdmin) {
    return (
      <div className="mx-auto max-w-lg py-20 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
          <ShieldAlert className="size-7" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-foreground">Super Admin Access Required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Only authorized {APP_BRANDING.appName} platform administrators can access multi-tenant
          management.
        </p>
      </div>
    );
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCreateCafe = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/super-admin/cafes', {
        ...newCafe,
        initial_tables: Number(newCafe.initial_tables) || 0,
      });
      toast.success('Cafe onboarded successfully');
      setCreateOpen(false);
      setNewCafe({
        name: '',
        location: '',
        owner_name: '',
        owner_email: '',
        owner_password: '',
        initial_tables: '5',
        payment_status: 'paid',
        status: 'active',
      });
      await refreshAll();
    } catch {
      toast.error('Could not create cafe');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (cafeId: string, status: string) => {
    setBusy(true);
    try {
      await api.post(`/super-admin/cafes/${cafeId}/status`, { status });
      toast.success(`Cafe marked as ${status}`);
      await refreshAll();
    } catch {
      toast.error('Could not update cafe status');
    } finally {
      setBusy(false);
    }
  };

  const handlePaymentUpdate = async (paymentId: string, status: 'pending' | 'paid' | 'cancelled') => {
    setBusy(true);
    try {
      await api.put(`/super-admin/payments/${paymentId}`, { status });
      toast.success(`Onboarding payment marked as ${status}`);
      await refreshAll();
    } catch {
      toast.error('Could not update payment status');
    } finally {
      setBusy(false);
    }
  };

  const handleSeedDemo = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/super-admin/demo/seed-daily-grind', {});
      setDemoResult(data);
      toast.success(data.created ? 'The Daily Grind seeded!' : 'The Daily Grind already exists');
      await refreshAll();
    } catch {
      toast.error('Failed to seed demo cafe');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.put('/super-admin/settings', settings);
      toast.success('Platform settings saved');
      await refreshAll();
    } catch {
      toast.error('Could not save settings');
    } finally {
      setBusy(false);
    }
  };

  const filteredCafes = cafes.filter((c) => {
    if (statusFilter !== 'all' && c.status !== statusFilter) return false;
    if (paymentFilter !== 'all' && c.payment_status !== paymentFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.slug.toLowerCase().includes(q) ||
      (c.location ?? '').toLowerCase().includes(q) ||
      (c.owner_email ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-brand">
            {APP_BRANDING.appName} Super Admin
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Welcome, {user?.name || 'Platform Owner'}
          </h1>
          <p className="text-sm text-muted-foreground">{APP_BRANDING.tagline}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleSeedDemo()}>
            <Sparkles className="me-1.5 size-4 text-brand" />
            Seed Demo: The Daily Grind
          </Button>
          <Button
            size="sm"
            className="bg-brand text-primary-foreground hover:bg-brand-hover"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="me-1.5 size-4" />
            Onboard New Cafe
          </Button>
        </div>
      </div>

      {/* Demo Seed Banner */}
      {demoResult && (
        <div className="rounded-2xl border border-brand/40 bg-brand-light p-4 text-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-bold text-foreground">
                Demo Cafe Ready: {demoResult.cafe.name} (/menu/{demoResult.cafe.slug})
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Owner Login Email: <span className="font-mono font-semibold">{demoResult.owner_email}</span>
                {demoResult.initial_password && (
                  <>
                    {' '}
                    · Initial Password (save now):{' '}
                    <span className="font-mono font-semibold">{demoResult.initial_password}</span>
                  </>
                )}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {demoResult.tables.map((tbl) => (
                  <a
                    key={tbl.id}
                    href={`${origin}/menu?t=${tbl.token}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-xs font-medium text-brand shadow-xs hover:underline"
                  >
                    <span>{tbl.number}</span>
                    <ExternalLink className="size-3" />
                  </a>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDemoResult(null)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {(
          [
            ['overview', 'Platform Overview', Building2],
            ['cafes', 'Cafe Management', Building2],
            ['subscriptions', 'Subscriptions & Billing', CreditCard],
            ['users', 'Platform Users', Users],
            ['support', 'Support & Access', KeyRound],
            ['activity', 'Audit Logs', Activity],
            ['settings', 'Platform Settings', Settings],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors',
              tab === id
                ? 'bg-brand text-primary-foreground'
                : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className="size-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-8 animate-spin text-brand" />
        </div>
      ) : (
        <>
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Total Registered Cafes" value={overview.cafes.total} />
                <StatCard label="Active Cafes" value={overview.cafes.active} accent />
                <StatCard label="Suspended Cafes" value={overview.cafes.suspended} />
                <StatCard label="Inactive Cafes" value={overview.cafes.inactive} />
                <StatCard label="Total Registered Users" value={overview.users?.total ?? 0} />
                <StatCard label="Platform Orders" value={overview.orders?.total ?? 0} />
                <StatCard
                  label="Active Subscriptions"
                  value={overview.subscriptions?.active ?? 0}
                  sub={`${overview.subscriptions?.trial ?? 0} trial`}
                />
                <StatCard
                  label="Platform Revenue"
                  value={formatInr(overview.payments.total_revenue_inr)}
                  sub={`${overview.payments.paid_count} paid · ${overview.payments.pending_count} pending`}
                  accent
                />
              </div>

              <SuperAdminAnalyticsCharts
                cafes={overview.cafes}
                subscriptions={overview.subscriptions}
                growth={overview.growth}
              />

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-border bg-card p-5">
                  <h2 className="text-base font-bold text-foreground">Recent Cafes</h2>
                  <div className="mt-3 divide-y divide-border/60">
                    {overview.recent_cafes.map((cafe) => (
                      <div key={cafe.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="text-sm font-semibold text-foreground">{cafe.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {cafe.location || cafe.slug}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize',
                            STATUS_BADGE[cafe.status] ?? 'bg-muted text-muted-foreground',
                          )}
                        >
                          {cafe.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-card p-5">
                  <h2 className="text-base font-bold text-foreground">Recent Platform Activity</h2>
                  <div className="mt-3 divide-y divide-border/60">
                    {overview.recent_activity.map((item) => (
                      <div key={item.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <span className="font-semibold text-foreground">{item.action}</span>
                          {item.cafe_name && (
                            <span className="ms-1.5 text-muted-foreground">· {item.cafe_name}</span>
                          )}
                        </div>
                        <span className="font-mono text-muted-foreground">
                          {item.created_at.slice(0, 10)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'cafes' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search cafes by name, slug, location, or owner email..."
                    className="w-full rounded-xl border border-input bg-card py-2 pe-3 ps-9 text-sm"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-input bg-card px-3 py-2 text-sm"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                  <option value="suspended">Suspended</option>
                  <option value="inactive">Inactive</option>
                </select>
                <select
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  className="rounded-xl border border-input bg-card px-3 py-2 text-sm"
                >
                  <option value="all">All Payments</option>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredCafes.map((cafe) => (
                  <div
                    key={cafe.id}
                    className="flex flex-col rounded-2xl border border-border bg-card p-5 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-foreground">{cafe.name}</h3>
                        <p className="text-xs text-muted-foreground">
                          {cafe.location || `/menu/${cafe.slug}`}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize',
                          STATUS_BADGE[cafe.status] ?? 'bg-muted',
                        )}
                      >
                        {cafe.status}
                      </span>
                    </div>

                    <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                      <p>Owner: {cafe.owner_email || 'Not assigned'}</p>
                      <p>Staff accounts: {cafe.staff_count ?? 0}</p>
                      <p>
                        Onboarding Fee:{' '}
                        <span className="font-semibold capitalize text-foreground">
                          {cafe.payment_status || 'pending'}
                        </span>
                      </p>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 pt-3 border-t border-border/60">
                      <Button variant="outline" size="sm" onClick={() => setSelectedCafe(cafe)}>
                        Details
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          window.open(`${origin}/menu/${cafe.slug}`, '_blank', 'noopener,noreferrer')
                        }
                      >
                        <ExternalLink className="me-1 size-3.5" />
                        Menu
                      </Button>
                      {cafe.status !== 'active' ? (
                        <Button
                          size="sm"
                          className="bg-brand text-primary-foreground hover:bg-brand-hover"
                          disabled={busy}
                          onClick={() => void handleStatusChange(cafe.id, 'active')}
                        >
                          <CheckCircle2 className="me-1 size-3.5" />
                          Activate
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleStatusChange(cafe.id, 'suspended')}
                        >
                          <PauseCircle className="me-1 size-3.5" />
                          Suspend
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'subscriptions' && (
            <SuperAdminSubscriptionsTab
              payments={payments}
              paymentSummary={paymentSummary}
              cafes={cafes}
              busy={busy}
              onMarkPaid={(id) => void handlePaymentUpdate(id, 'paid')}
              onRefresh={refreshAll}
            />
          )}

          {tab === 'users' && <SuperAdminUsersAndSupportTab mode="users" />}
          {tab === 'support' && <SuperAdminUsersAndSupportTab mode="support" />}

          {tab === 'activity' && <SuperAdminAuditLogsTab activity={activity} />}

          {tab === 'settings' && (
            <form
              onSubmit={handleSaveSettings}
              className="max-w-xl space-y-4 rounded-2xl border border-border bg-card p-6"
            >
              <h2 className="text-base font-bold text-foreground">BrewDesk Platform Settings</h2>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Platform Name</label>
                <input
                  type="text"
                  value={settings.platform_name ?? 'BrewDesk'}
                  onChange={(e) => setSettings((s) => ({ ...s, platform_name: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Tagline</label>
                <input
                  type="text"
                  value={settings.platform_tagline ?? 'Less Managing, More Brewing.'}
                  onChange={(e) => setSettings((s) => ({ ...s, platform_tagline: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  One-Time Onboarding Fee (INR)
                </label>
                <input
                  type="number"
                  value={settings.onboarding_fee_inr ?? '15000'}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, onboarding_fee_inr: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Support Email</label>
                <input
                  type="email"
                  value={settings.support_email ?? ''}
                  onChange={(e) => setSettings((s) => ({ ...s, support_email: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <Button
                type="submit"
                disabled={busy}
                className="bg-brand text-primary-foreground hover:bg-brand-hover"
              >
                Save Platform Settings
              </Button>
            </form>
          )}
        </>
      )}

      {/* Onboard New Cafe Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateCafe}
            className="w-full max-w-lg space-y-4 rounded-3xl bg-card p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-lg font-bold text-foreground">Onboard New Cafe</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Cafe Name *</label>
                <input
                  required
                  type="text"
                  value={newCafe.name}
                  onChange={(e) => setNewCafe((c) => ({ ...c, name: e.target.value }))}
                  placeholder="e.g., The Daily Grind"
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Location</label>
                <input
                  type="text"
                  value={newCafe.location}
                  onChange={(e) => setNewCafe((c) => ({ ...c, location: e.target.value }))}
                  placeholder="Kota, Rajasthan"
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Owner Name</label>
                <input
                  type="text"
                  value={newCafe.owner_name}
                  onChange={(e) => setNewCafe((c) => ({ ...c, owner_name: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Owner Email</label>
                <input
                  type="email"
                  value={newCafe.owner_email}
                  onChange={(e) => setNewCafe((c) => ({ ...c, owner_email: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Initial Owner Password
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={newCafe.owner_password}
                  onChange={(e) => setNewCafe((c) => ({ ...c, owner_password: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Initial Tables</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={newCafe.initial_tables}
                  onChange={(e) => setNewCafe((c) => ({ ...c, initial_tables: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  ₹15,000 Onboarding Payment
                </label>
                <select
                  value={newCafe.payment_status}
                  onChange={(e) => setNewCafe((c) => ({ ...c, payment_status: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Cafe Status</label>
                <select
                  value={newCafe.status}
                  onChange={(e) => setNewCafe((c) => ({ ...c, status: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="bg-brand text-primary-foreground hover:bg-brand-hover"
              >
                Create Cafe
              </Button>
            </div>
          </form>
        </div>
      )}
      <SuperAdminCafeDetailModal
        cafe={selectedCafe}
        onClose={() => setSelectedCafe(null)}
        onUpdated={refreshAll}
      />
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-bold tabular-nums',
          accent ? 'text-brand' : 'text-foreground',
        )}
      >
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
