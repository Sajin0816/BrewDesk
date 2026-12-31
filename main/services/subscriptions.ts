import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getDatabase, now, withTxn } from '../db';

export type BillingCycle = 'trial' | 'monthly' | 'annual';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired';

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthly_price_inr: number;
  annual_price_inr: number;
  trial_days: number;
  max_tables: number;
  max_staff: number;
  max_products: number;
  features: Record<string, boolean>;
  is_active: boolean;
}

export interface CafeSubscriptionRecord {
  id: string;
  cafe_id: string;
  plan_id: string;
  billing_cycle: BillingCycle;
  status: SubscriptionStatus;
  current_period_start: string;
  current_period_end: string;
  grace_until: string | null;
  cancel_at_period_end: boolean;
  cancelled_at: string | null;
  provider: string;
  provider_subscription_id: string | null;
}

export class SubscriptionError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function addDaysSql(days: number): string {
  return new Date(Date.now() + days * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function parsePlanRow(row: Record<string, unknown>): SubscriptionPlan {
  let features: Record<string, boolean> = {};
  try {
    const parsed = JSON.parse(String(row.features_json || '{}'));
    if (parsed && typeof parsed === 'object') features = parsed;
  } catch {
    features = {};
  }
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    monthly_price_inr: Number(row.monthly_price_inr ?? 0),
    annual_price_inr: Number(row.annual_price_inr ?? 0),
    trial_days: Number(row.trial_days ?? 14),
    max_tables: Number(row.max_tables ?? -1),
    max_staff: Number(row.max_staff ?? -1),
    max_products: Number(row.max_products ?? -1),
    features,
    is_active: Number(row.is_active ?? 1) === 1,
  };
}

function parseSubscriptionRow(row: Record<string, unknown>): CafeSubscriptionRecord {
  return {
    id: String(row.id),
    cafe_id: String(row.cafe_id),
    plan_id: String(row.plan_id),
    billing_cycle: String(row.billing_cycle) as BillingCycle,
    status: String(row.status) as SubscriptionStatus,
    current_period_start: String(row.current_period_start),
    current_period_end: String(row.current_period_end),
    grace_until: row.grace_until ? String(row.grace_until) : null,
    cancel_at_period_end: Number(row.cancel_at_period_end ?? 0) === 1,
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    provider: String(row.provider || 'manual'),
    provider_subscription_id: row.provider_subscription_id
      ? String(row.provider_subscription_id)
      : null,
  };
}

export function listPlans(includeInactive = false): SubscriptionPlan[] {
  const db = getDatabase();
  const rows = (
    includeInactive
      ? db.prepare('SELECT * FROM subscription_plans ORDER BY monthly_price_inr ASC').all()
      : db
          .prepare(
            'SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY monthly_price_inr ASC',
          )
          .all()
  ) as Record<string, unknown>[];
  return rows.map(parsePlanRow);
}

export function getPlanByIdOrCode(idOrCode: string): SubscriptionPlan | null {
  const row = getDatabase()
    .prepare('SELECT * FROM subscription_plans WHERE id = ? OR code = ? LIMIT 1')
    .get(idOrCode, idOrCode) as Record<string, unknown> | undefined;
  return row ? parsePlanRow(row) : null;
}

export function createPlan(input: {
  code: string;
  name: string;
  description?: string | null;
  monthly_price_inr: number;
  annual_price_inr: number;
  trial_days?: number;
  max_tables: number;
  max_staff: number;
  max_products: number;
  features?: Record<string, boolean>;
}): SubscriptionPlan {
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(code)) {
    throw new SubscriptionError(400, 'invalid_plan_code', 'Invalid plan code.');
  }
  const ts = now();
  const id = `plan-${code}`;
  getDatabase()
    .prepare(
      `INSERT INTO subscription_plans
        (id, code, name, description, monthly_price_inr, annual_price_inr, trial_days,
         max_tables, max_staff, max_products, features_json, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      id,
      code,
      input.name.trim(),
      input.description?.trim() || null,
      Math.max(0, Math.round(input.monthly_price_inr)),
      Math.max(0, Math.round(input.annual_price_inr)),
      Math.max(0, Math.round(input.trial_days ?? 14)),
      Math.round(input.max_tables),
      Math.round(input.max_staff),
      Math.round(input.max_products),
      JSON.stringify(input.features ?? {}),
      ts,
      ts,
    );
  const created = getPlanByIdOrCode(id);
  if (!created) throw new SubscriptionError(500, 'plan_create_failed', 'Failed to create plan.');
  return created;
}

export function updatePlan(
  id: string,
  patch: Partial<{
    name: string;
    description: string | null;
    monthly_price_inr: number;
    annual_price_inr: number;
    trial_days: number;
    max_tables: number;
    max_staff: number;
    max_products: number;
    features: Record<string, boolean>;
    is_active: boolean;
  }>,
): SubscriptionPlan {
  const existing = getPlanByIdOrCode(id);
  if (!existing) throw new SubscriptionError(404, 'plan_not_found', 'Plan not found.');
  getDatabase()
    .prepare(
      `UPDATE subscription_plans
       SET name = ?, description = ?, monthly_price_inr = ?, annual_price_inr = ?,
           trial_days = ?, max_tables = ?, max_staff = ?, max_products = ?,
           features_json = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      patch.name !== undefined ? patch.name.trim() : existing.name,
      patch.description !== undefined ? patch.description : existing.description,
      patch.monthly_price_inr !== undefined
        ? Math.max(0, Math.round(patch.monthly_price_inr))
        : existing.monthly_price_inr,
      patch.annual_price_inr !== undefined
        ? Math.max(0, Math.round(patch.annual_price_inr))
        : existing.annual_price_inr,
      patch.trial_days !== undefined ? Math.max(0, Math.round(patch.trial_days)) : existing.trial_days,
      patch.max_tables !== undefined ? Math.round(patch.max_tables) : existing.max_tables,
      patch.max_staff !== undefined ? Math.round(patch.max_staff) : existing.max_staff,
      patch.max_products !== undefined ? Math.round(patch.max_products) : existing.max_products,
      JSON.stringify(patch.features !== undefined ? patch.features : existing.features),
      patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
      now(),
      existing.id,
    );
  return getPlanByIdOrCode(existing.id)!;
}

export function getCafeUsage(cafeId: string): {
  tables: number;
  staff: number;
  products: number;
} {
  const db = getDatabase();
  const tables = (
    db.prepare('SELECT COUNT(*) AS n FROM tables WHERE cafe_id = ? AND is_active = 1').get(cafeId) as {
      n: number;
    }
  ).n;
  const staff = (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM users WHERE cafe_id = ? AND is_active = 1 AND is_super_admin = 0',
      )
      .get(cafeId) as { n: number }
  ).n;
  const products = (
    db
      .prepare('SELECT COUNT(*) AS n FROM products WHERE cafe_id = ? AND deleted_at IS NULL')
      .get(cafeId) as { n: number }
  ).n;
  return { tables, staff, products };
}

export function getCafeSubscription(cafeId: string): {
  subscription: CafeSubscriptionRecord | null;
  plan: SubscriptionPlan | null;
  usage: { tables: number; staff: number; products: number };
  invoices: Record<string, unknown>[];
} {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM cafe_subscriptions WHERE cafe_id = ? LIMIT 1')
    .get(cafeId) as Record<string, unknown> | undefined;
  const subscription = row ? parseSubscriptionRow(row) : null;
  const plan = subscription ? getPlanByIdOrCode(subscription.plan_id) : null;
  const invoices = db
    .prepare('SELECT * FROM subscription_invoices WHERE cafe_id = ? ORDER BY created_at DESC LIMIT 25')
    .all(cafeId) as Record<string, unknown>[];
  return {
    subscription,
    plan,
    usage: getCafeUsage(cafeId),
    invoices,
  };
}

export function startTrial(cafeId: string, planIdOrCode: string): CafeSubscriptionRecord {
  const plan = getPlanByIdOrCode(planIdOrCode);
  if (!plan || !plan.is_active) {
    throw new SubscriptionError(404, 'plan_not_found', 'Subscription plan not found.');
  }
  const ts = now();
  const periodEnd = addDaysSql(Math.max(1, plan.trial_days));
  const id = `sub-${cafeId}`;
  getDatabase()
    .prepare(
      `INSERT INTO cafe_subscriptions
        (id, cafe_id, plan_id, billing_cycle, status, current_period_start, current_period_end,
         grace_until, cancel_at_period_end, cancelled_at, provider, created_at, updated_at)
       VALUES (?, ?, ?, 'trial', 'trialing', ?, ?, NULL, 0, NULL, 'trial', ?, ?)
       ON CONFLICT(cafe_id) DO UPDATE SET
         plan_id = excluded.plan_id,
         billing_cycle = 'trial',
         status = 'trialing',
         current_period_start = excluded.current_period_start,
         current_period_end = excluded.current_period_end,
         grace_until = NULL,
         cancel_at_period_end = 0,
         cancelled_at = NULL,
         updated_at = excluded.updated_at`,
    )
    .run(id, cafeId, plan.id, ts, periodEnd, ts, ts);
  return getCafeSubscription(cafeId).subscription!;
}

export function changePlan(
  cafeId: string,
  planIdOrCode: string,
  billingCycle: 'monthly' | 'annual',
  provider = 'manual',
  providerEventId?: string,
): { subscription: CafeSubscriptionRecord; invoice: Record<string, unknown> } {
  const plan = getPlanByIdOrCode(planIdOrCode);
  if (!plan || !plan.is_active) {
    throw new SubscriptionError(404, 'plan_not_found', 'Subscription plan not found.');
  }
  const ts = now();
  const periodEnd = addDaysSql(billingCycle === 'annual' ? 365 : 30);
  const amount = billingCycle === 'annual' ? plan.annual_price_inr : plan.monthly_price_inr;
  const subId = `sub-${cafeId}`;
  const invoiceId = `inv-${randomUUID()}`;

  withTxn(() => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO cafe_subscriptions
        (id, cafe_id, plan_id, billing_cycle, status, current_period_start, current_period_end,
         grace_until, cancel_at_period_end, cancelled_at, provider, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, NULL, 0, NULL, ?, ?, ?)
       ON CONFLICT(cafe_id) DO UPDATE SET
         plan_id = excluded.plan_id,
         billing_cycle = excluded.billing_cycle,
         status = 'active',
         current_period_start = excluded.current_period_start,
         current_period_end = excluded.current_period_end,
         grace_until = NULL,
         cancel_at_period_end = 0,
         cancelled_at = NULL,
         provider = excluded.provider,
         updated_at = excluded.updated_at`,
    ).run(subId, cafeId, plan.id, billingCycle, ts, periodEnd, provider, ts, ts);

    db.prepare(
      `INSERT INTO subscription_invoices
        (id, cafe_id, subscription_id, plan_id, amount_inr, billing_cycle, status, provider_event_id, paid_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`,
    ).run(invoiceId, cafeId, subId, plan.id, amount, billingCycle, providerEventId ?? null, ts, ts);
  });

  const sub = getCafeSubscription(cafeId).subscription!;
  const invoice = getDatabase()
    .prepare('SELECT * FROM subscription_invoices WHERE id = ?')
    .get(invoiceId) as Record<string, unknown>;
  return { subscription: sub, invoice };
}

export function cancelSubscription(cafeId: string, immediate = false): CafeSubscriptionRecord {
  const existing = getCafeSubscription(cafeId).subscription;
  if (!existing) {
    throw new SubscriptionError(404, 'subscription_not_found', 'No subscription found for cafe.');
  }
  const ts = now();
  if (immediate) {
    getDatabase()
      .prepare(
        `UPDATE cafe_subscriptions
         SET status = 'cancelled', cancel_at_period_end = 0, cancelled_at = ?, updated_at = ?
         WHERE cafe_id = ?`,
      )
      .run(ts, ts, cafeId);
  } else {
    getDatabase()
      .prepare(
        `UPDATE cafe_subscriptions
         SET cancel_at_period_end = 1, cancelled_at = ?, updated_at = ?
         WHERE cafe_id = ?`,
      )
      .run(ts, ts, cafeId);
  }
  return getCafeSubscription(cafeId).subscription!;
}

export function markPastDueWithGrace(cafeId: string, graceDays = 7): CafeSubscriptionRecord {
  const existing = getCafeSubscription(cafeId).subscription;
  if (!existing) {
    throw new SubscriptionError(404, 'subscription_not_found', 'No subscription found for cafe.');
  }
  const ts = now();
  const graceUntil = addDaysSql(Math.max(0, graceDays));
  getDatabase()
    .prepare(
      `UPDATE cafe_subscriptions
       SET status = 'past_due', grace_until = ?, updated_at = ?
       WHERE cafe_id = ?`,
    )
    .run(graceUntil, ts, cafeId);
  return getCafeSubscription(cafeId).subscription!;
}

export function sweepExpiredSubscriptions(asOfIso?: string): { expired: number; cancelled: number } {
  const db = getDatabase();
  const ts = asOfIso || now();
  const expiredRes = db
    .prepare(
      `UPDATE cafe_subscriptions
       SET status = 'expired', updated_at = ?
       WHERE (status = 'trialing' AND current_period_end < ?)
          OR (status = 'past_due' AND grace_until IS NOT NULL AND grace_until < ?)`,
    )
    .run(ts, ts, ts);
  const cancelRes = db
    .prepare(
      `UPDATE cafe_subscriptions
       SET status = 'cancelled', updated_at = ?
       WHERE cancel_at_period_end = 1 AND status IN ('active', 'trialing') AND current_period_end < ?`,
    )
    .run(ts, ts);
  return { expired: expiredRes.changes, cancelled: cancelRes.changes };
}

export function assertWithinPlanLimit(
  cafeId: string | null,
  resource: 'tables' | 'staff' | 'products',
): void {
  if (!cafeId) return;
  const { subscription, plan, usage } = getCafeSubscription(cafeId);
  if (!subscription || !plan) return;

  if (subscription.status === 'expired' || subscription.status === 'cancelled') {
    throw new SubscriptionError(
      403,
      'subscription_inactive',
      `Your subscription is ${subscription.status}. Renew your plan to add more ${resource}.`,
    );
  }
  if (subscription.status === 'past_due' && subscription.grace_until && subscription.grace_until < now()) {
    throw new SubscriptionError(
      403,
      'subscription_grace_expired',
      `Your grace period has ended. Update billing to add more ${resource}.`,
    );
  }

  const limitMap = {
    tables: plan.max_tables,
    staff: plan.max_staff,
    products: plan.max_products,
  };
  const limit = limitMap[resource];
  if (limit >= 0 && usage[resource] >= limit) {
    throw new SubscriptionError(
      403,
      'plan_limit_reached',
      `Your ${plan.name} plan allows up to ${limit} ${resource}. Upgrade your plan to add more.`,
    );
  }
}

export function hasCafeFeature(cafeId: string | null, feature: string): boolean {
  if (!cafeId) return true;
  const { subscription, plan } = getCafeSubscription(cafeId);
  if (!subscription || !plan) return true;
  if (subscription.status === 'expired' || subscription.status === 'cancelled') return false;
  return Boolean(plan.features[feature]);
}

export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secretOverride?: string,
): boolean {
  const secret = (secretOverride ?? process.env.BILLING_WEBHOOK_SECRET ?? '').trim();
  if (!secret || !signatureHeader) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signatureHeader.trim().replace(/^sha256=/i, '');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function processBillingWebhook(payload: {
  event_id: string;
  event_type: 'invoice.paid' | 'invoice.payment_failed' | 'subscription.cancelled';
  cafe_id: string;
  plan_id?: string;
  billing_cycle?: 'monthly' | 'annual';
  amount_inr?: number;
  grace_days?: number;
}): { duplicate: boolean; status: string } {
  const eventId = payload.event_id?.trim();
  if (!eventId) {
    throw new SubscriptionError(400, 'missing_event_id', 'event_id is required.');
  }
  const db = getDatabase();
  const existing = db
    .prepare('SELECT id, status FROM subscription_invoices WHERE provider_event_id = ? LIMIT 1')
    .get(eventId) as { id: string; status: string } | undefined;
  if (existing) {
    return { duplicate: true, status: existing.status };
  }

  const sub = getCafeSubscription(payload.cafe_id).subscription;
  if (!sub && payload.event_type !== 'invoice.paid') {
    throw new SubscriptionError(404, 'subscription_not_found', 'Cafe subscription not found.');
  }

  if (payload.event_type === 'invoice.paid') {
    const targetPlan = payload.plan_id || sub?.plan_id || 'plan-starter';
    const cycle = payload.billing_cycle || (sub?.billing_cycle === 'annual' ? 'annual' : 'monthly');
    changePlan(payload.cafe_id, targetPlan, cycle, 'webhook', eventId);
    return { duplicate: false, status: 'active' };
  }

  if (payload.event_type === 'invoice.payment_failed') {
    const updated = markPastDueWithGrace(payload.cafe_id, payload.grace_days ?? 7);
    const ts = now();
    db.prepare(
      `INSERT INTO subscription_invoices
        (id, cafe_id, subscription_id, plan_id, amount_inr, billing_cycle, status, provider_event_id, paid_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, NULL, ?)`,
    ).run(
      `inv-${randomUUID()}`,
      payload.cafe_id,
      updated.id,
      updated.plan_id,
      Math.max(0, Math.round(payload.amount_inr ?? 0)),
      updated.billing_cycle,
      eventId,
      ts,
    );
    return { duplicate: false, status: updated.status };
  }

  const cancelled = cancelSubscription(payload.cafe_id, true);
  return { duplicate: false, status: cancelled.status };
}
