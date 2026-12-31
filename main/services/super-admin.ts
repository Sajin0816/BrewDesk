/**
 * BrewDesk Super Admin platform services:
 * - Multi-tenant cafe lifecycle (create, edit, activate, suspend, deactivate)
 * - One-time INR 15,000 onboarding payment tracking (no recurring subscriptions)
 * - Platform settings and platform-level audit activity
 */
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { APP_BRANDING, normalizeCafeBranding } from '../../shared/branding';
import { getDatabase, now, withTxn } from '../db';
import { newToken } from './table-qr';

export class SuperAdminError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SuperAdminError';
  }
}

export const CAFE_STATUSES = ['pending', 'active', 'suspended', 'inactive'] as const;
export type CafeStatus = (typeof CAFE_STATUSES)[number];

export const ONBOARDING_PAYMENT_STATUSES = ['pending', 'paid', 'cancelled'] as const;
export type OnboardingPaymentStatus = (typeof ONBOARDING_PAYMENT_STATUSES)[number];

export function slugifyCafeName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `cafe-${randomBytes(3).toString('hex')}`;
}

export function recordPlatformAudit(
  actorId: string | null,
  action: string,
  cafeId: string | null,
  details?: Record<string, unknown>,
): void {
  getDatabase()
    .prepare(
      `INSERT INTO platform_audit_logs (id, actor_id, action, cafe_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actorId,
      action,
      cafeId,
      details ? JSON.stringify(details) : null,
      now(),
    );
}

export function getPlatformOverview() {
  const db = getDatabase();
  const cafeCounts = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended,
         SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS inactive,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
       FROM cafes`,
    )
    .get() as Record<string, number | null>;

  const paymentCounts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) AS total_revenue
       FROM onboarding_payments`,
    )
    .get() as Record<string, number | null>;

  const recentCafes = db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.location, c.status, c.currency, c.created_at,
              (SELECT p.status FROM onboarding_payments p WHERE p.cafe_id = c.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status
       FROM cafes c
       ORDER BY c.created_at DESC
       LIMIT 6`,
    )
    .all();

  const recentActivity = db
    .prepare(
      `SELECT l.id, l.actor_id, u.name AS actor_name, u.email AS actor_email,
              l.action, l.cafe_id, c.name AS cafe_name, l.details_json, l.created_at
       FROM platform_audit_logs l
       LEFT JOIN cafes c ON c.id = l.cafe_id
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.created_at DESC
       LIMIT 12`,
    )
    .all();

  const userCounts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active
       FROM users
       WHERE COALESCE(is_super_admin, 0) = 0`,
    )
    .get() as { total: number; active: number | null } | undefined;

  const orderCounts = db.prepare('SELECT COUNT(*) AS total FROM orders').get() as
    | { total: number }
    | undefined;

  const growth = db
    .prepare(
      `SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS count
       FROM cafes
       WHERE created_at IS NOT NULL AND length(created_at) >= 7
       GROUP BY substr(created_at, 1, 7)
       ORDER BY month ASC
       LIMIT 12`,
    )
    .all() as Array<{ month: string; count: number }>;

  let subscriptions = { active: 0, trial: 0, past_due: 0, cancelled: 0, total: 0 };
  try {
    const subRow = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN status = 'trial' THEN 1 ELSE 0 END) AS trial,
                SUM(CASE WHEN status = 'past_due' THEN 1 ELSE 0 END) AS past_due,
                SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
         FROM cafe_subscriptions`,
      )
      .get() as Record<string, number | null> | undefined;
    subscriptions = {
      total: Number(subRow?.total ?? 0),
      active: Number(subRow?.active ?? 0),
      trial: Number(subRow?.trial ?? 0),
      past_due: Number(subRow?.past_due ?? 0),
      cancelled: Number(subRow?.cancelled ?? 0),
    };
  } catch {
    // Table may not exist in minimal pre-v176 fixtures.
  }

  return {
    cafes: {
      total: Number(cafeCounts?.total ?? 0),
      active: Number(cafeCounts?.active ?? 0),
      suspended: Number(cafeCounts?.suspended ?? 0),
      inactive: Number(cafeCounts?.inactive ?? 0),
      pending: Number(cafeCounts?.pending ?? 0),
    },
    users: {
      total: Number(userCounts?.total ?? 0),
      active: Number(userCounts?.active ?? 0),
    },
    orders: {
      total: Number(orderCounts?.total ?? 0),
    },
    subscriptions,
    growth,
    payments: {
      standard_fee_inr: APP_BRANDING.onboardingFeeInr,
      paid_count: Number(paymentCounts?.paid_count ?? 0),
      pending_count: Number(paymentCounts?.pending_count ?? 0),
      total_revenue_inr: Number(paymentCounts?.total_revenue ?? 0),
    },
    recent_cafes: recentCafes,
    recent_activity: recentActivity,
  };
}

export function listPlatformUsers() {
  return getDatabase()
    .prepare(
      `SELECT id, email, name, role, is_active, is_super_admin, created_at
       FROM users
       WHERE COALESCE(is_super_admin, 0) = 1
       ORDER BY created_at DESC`,
    )
    .all();
}

export function listCafes(filters: {
  search?: string;
  status?: string;
  paymentStatus?: string;
} = {}) {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT u.email FROM users u WHERE u.cafe_id = c.id AND u.role = 'owner' LIMIT 1) AS owner_email,
              (SELECT u.name FROM users u WHERE u.cafe_id = c.id AND u.role = 'owner' LIMIT 1) AS owner_name,
              (SELECT COUNT(*) FROM users u WHERE u.cafe_id = c.id AND COALESCE(u.is_super_admin, 0) = 0) AS staff_count,
              (SELECT p.id FROM onboarding_payments p WHERE p.cafe_id = c.id ORDER BY p.created_at DESC LIMIT 1) AS payment_id,
              (SELECT p.status FROM onboarding_payments p WHERE p.cafe_id = c.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status,
              (SELECT p.amount FROM onboarding_payments p WHERE p.cafe_id = c.id ORDER BY p.created_at DESC LIMIT 1) AS payment_amount
       FROM cafes c
       ORDER BY c.created_at DESC`,
    )
    .all() as Record<string, unknown>[];

  const q = filters.search?.trim().toLowerCase() ?? '';
  return rows.filter((row) => {
    if (filters.status && filters.status !== 'all' && row.status !== filters.status) return false;
    if (
      filters.paymentStatus &&
      filters.paymentStatus !== 'all' &&
      row.payment_status !== filters.paymentStatus
    ) {
      return false;
    }
    if (!q) return true;
    return (
      String(row.name ?? '').toLowerCase().includes(q) ||
      String(row.slug ?? '').toLowerCase().includes(q) ||
      String(row.location ?? '').toLowerCase().includes(q) ||
      String(row.owner_email ?? '').toLowerCase().includes(q)
    );
  });
}

export function getCafeDetail(cafeId: string) {
  const db = getDatabase();
  const cafe = db.prepare('SELECT * FROM cafes WHERE id = ?').get(cafeId) as
    | Record<string, unknown>
    | undefined;
  if (!cafe) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');

  const owners = db
    .prepare(
      `SELECT id, name, email, role, is_active, created_at
       FROM users WHERE cafe_id = ? AND role = 'owner' AND is_super_admin = 0 ORDER BY created_at`,
    )
    .all(cafeId);
  const payments = db
    .prepare(`SELECT * FROM onboarding_payments WHERE cafe_id = ? ORDER BY created_at DESC`)
    .all(cafeId);

  return { cafe, owners, payments };
}

export async function createCafe(
  input: Record<string, unknown>,
  actorId: string,
) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw new SuperAdminError(400, 'invalid_name', 'Cafe name is required');

  const db = getDatabase();
  const rawSlug = typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : name;
  let slug = slugifyCafeName(rawSlug);
  const slugConflict = db.prepare('SELECT 1 FROM cafes WHERE slug = ?').get(slug);
  if (slugConflict) {
    slug = `${slug}-${randomBytes(2).toString('hex')}`;
  }

  const ownerEmail =
    typeof input.owner_email === 'string' ? input.owner_email.trim().toLowerCase() : '';
  const ownerName =
    typeof input.owner_name === 'string' && input.owner_name.trim()
      ? input.owner_name.trim()
      : `${name} Owner`;
  const ownerPassword =
    typeof input.owner_password === 'string' ? input.owner_password : '';

  if (ownerEmail) {
    if (!ownerPassword || ownerPassword.length < 6) {
      throw new SuperAdminError(
        400,
        'invalid_password',
        'Owner password must be at least 6 characters',
      );
    }
    const existingUser = db
      .prepare('SELECT 1 FROM users WHERE is_super_admin = 1 AND lower(trim(email)) = ?')
      .get(ownerEmail);
    if (existingUser) {
      throw new SuperAdminError(409, 'email_in_use', 'An account with this email already exists');
    }
  }

  const passwordHash = ownerEmail ? await bcrypt.hash(ownerPassword, 10) : null;
  const cafeId = randomUUID();
  const ts = now();
  const branding = normalizeCafeBranding(input.branding);
  const status: CafeStatus = (CAFE_STATUSES as readonly unknown[]).includes(input.status)
    ? (input.status as CafeStatus)
    : 'pending';
  const paymentStatus: OnboardingPaymentStatus = (
    ONBOARDING_PAYMENT_STATUSES as readonly unknown[]
  ).includes(input.payment_status)
    ? (input.payment_status as OnboardingPaymentStatus)
    : 'pending';
  const tableCount = Math.max(0, Math.min(50, Number(input.initial_tables) || 0));

  withTxn(() => {
    db.prepare(
      `INSERT INTO cafes (
         id, slug, name, description, location, address, phone, email, opening_hours,
         currency, status, branding_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      cafeId,
      slug,
      name,
      typeof input.description === 'string' ? input.description.trim() : null,
      typeof input.location === 'string' ? input.location.trim() : null,
      typeof input.address === 'string' ? input.address.trim() : null,
      typeof input.phone === 'string' ? input.phone.trim() : null,
      typeof input.email === 'string' ? input.email.trim() : null,
      typeof input.opening_hours === 'string' ? input.opening_hours.trim() : null,
      typeof input.currency === 'string' && input.currency.trim() ? input.currency.trim() : 'INR',
      status,
      JSON.stringify(branding),
      ts,
      ts,
    );

    if (ownerEmail && passwordHash) {
      const ownerId = randomUUID();
      db.prepare(
        `INSERT INTO users (id, name, email, password, role, is_active, cafe_id, is_super_admin, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'owner', 1, ?, 0, ?, ?)`,
      ).run(ownerId, ownerName, ownerEmail, passwordHash, cafeId, ts, ts);
      recordPlatformAudit(actorId, 'cafe.owner_created', cafeId, { email: ownerEmail });
    }

    db.prepare(
      `INSERT INTO onboarding_payments (
         id, cafe_id, amount, currency, status, reference_id, notes, paid_at, recorded_by, created_at, updated_at
       ) VALUES (?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      cafeId,
      Number(input.onboarding_amount) || APP_BRANDING.onboardingFeeInr,
      paymentStatus,
      typeof input.payment_reference === 'string' ? input.payment_reference.trim() || null : null,
      typeof input.payment_notes === 'string' ? input.payment_notes.trim() || null : null,
      paymentStatus === 'paid' ? ts : null,
      actorId,
      ts,
      ts,
    );

    for (let i = 1; i <= tableCount; i++) {
      const tableId = randomUUID();
      const label = `Table ${String(i).padStart(2, '0')}`;
      db.prepare(
        `INSERT INTO tables (id, number, capacity, floor, status, is_active, cafe_id)
         VALUES (?, ?, 4, 'Main', 'available', 1, ?)`,
      ).run(tableId, label, cafeId);
      db.prepare(
        `INSERT INTO table_qr_codes (id, kind, table_id, token, enabled, created_at, cafe_id)
         VALUES (?, 'table', ?, ?, 1, ?, ?)`,
      ).run(randomUUID(), tableId, newToken(), ts, cafeId);
    }

    recordPlatformAudit(actorId, 'cafe.created', cafeId, { name, slug, status, paymentStatus });
  });

  return getCafeDetail(cafeId);
}

export function updateCafe(
  cafeId: string,
  input: Record<string, unknown>,
  actorId: string,
) {
  const db = getDatabase();
  const existing = db.prepare('SELECT * FROM cafes WHERE id = ?').get(cafeId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');

  const name =
    typeof input.name === 'string' && input.name.trim()
      ? input.name.trim()
      : String(existing.name);
  const branding = input.branding
    ? normalizeCafeBranding(input.branding)
    : normalizeCafeBranding(JSON.parse(String(existing.branding_json || '{}')));
  const ts = now();

  withTxn(() => {
    db.prepare(
      `UPDATE cafes SET
         name = ?, description = ?, location = ?, address = ?, phone = ?, email = ?,
         opening_hours = ?, currency = ?, branding_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      name,
      input.description !== undefined ? String(input.description ?? '').trim() || null : existing.description,
      input.location !== undefined ? String(input.location ?? '').trim() || null : existing.location,
      input.address !== undefined ? String(input.address ?? '').trim() || null : existing.address,
      input.phone !== undefined ? String(input.phone ?? '').trim() || null : existing.phone,
      input.email !== undefined ? String(input.email ?? '').trim() || null : existing.email,
      input.opening_hours !== undefined ? String(input.opening_hours ?? '').trim() || null : existing.opening_hours,
      typeof input.currency === 'string' && input.currency.trim() ? input.currency.trim() : existing.currency,
      JSON.stringify(branding),
      ts,
      cafeId,
    );
    recordPlatformAudit(actorId, 'cafe.updated', cafeId, { name });
  });

  return getCafeDetail(cafeId);
}

export function setCafeStatus(cafeId: string, status: unknown, actorId: string) {
  if (!(CAFE_STATUSES as readonly unknown[]).includes(status)) {
    throw new SuperAdminError(400, 'invalid_status', 'Invalid cafe status');
  }
  const db = getDatabase();
  const existing = db.prepare('SELECT id, name, status FROM cafes WHERE id = ?').get(cafeId) as
    | { id: string; name: string; status: string }
    | undefined;
  if (!existing) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');

  withTxn(() => {
    db.prepare('UPDATE cafes SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), cafeId);
    recordPlatformAudit(actorId, `cafe.status_${String(status)}`, cafeId, {
      from: existing.status,
      to: status,
    });
  });

  return getCafeDetail(cafeId);
}

export function listOnboardingPayments() {
  const db = getDatabase();
  const payments = db
    .prepare(
      `SELECT p.*, c.name AS cafe_name, c.slug AS cafe_slug, c.status AS cafe_status,
              (SELECT u.name FROM users u WHERE u.cafe_id = c.id AND u.role = 'owner' LIMIT 1) AS owner_name,
              (SELECT u.email FROM users u WHERE u.cafe_id = c.id AND u.role = 'owner' LIMIT 1) AS owner_email
       FROM onboarding_payments p
       JOIN cafes c ON c.id = p.cafe_id
       ORDER BY p.created_at DESC`,
    )
    .all();

  const summary = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid_cafes,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_payments,
         COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) AS total_revenue_inr
       FROM onboarding_payments`,
    )
    .get() as Record<string, number | null>;

  return {
    standard_fee_inr: APP_BRANDING.onboardingFeeInr,
    summary: {
      paid_cafes: Number(summary?.paid_cafes ?? 0),
      pending_payments: Number(summary?.pending_payments ?? 0),
      total_revenue_inr: Number(summary?.total_revenue_inr ?? 0),
    },
    payments,
  };
}

export function updateOnboardingPayment(
  paymentId: string,
  input: Record<string, unknown>,
  actorId: string,
) {
  const db = getDatabase();
  const existing = db.prepare('SELECT * FROM onboarding_payments WHERE id = ?').get(paymentId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new SuperAdminError(404, 'payment_not_found', 'Payment record not found');

  const status = input.status ?? existing.status;
  if (!(ONBOARDING_PAYMENT_STATUSES as readonly unknown[]).includes(status)) {
    throw new SuperAdminError(400, 'invalid_status', 'Invalid payment status');
  }
  const ts = now();
  const paidAt =
    status === 'paid'
      ? (typeof input.paid_at === 'string' && input.paid_at.trim() ? input.paid_at.trim() : existing.paid_at || ts)
      : null;

  withTxn(() => {
    db.prepare(
      `UPDATE onboarding_payments
       SET status = ?, reference_id = ?, notes = ?, paid_at = ?, recorded_by = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      status,
      input.reference_id !== undefined ? String(input.reference_id ?? '').trim() || null : existing.reference_id,
      input.notes !== undefined ? String(input.notes ?? '').trim() || null : existing.notes,
      paidAt,
      actorId,
      ts,
      paymentId,
    );
    recordPlatformAudit(actorId, 'onboarding_payment.updated', String(existing.cafe_id), {
      payment_id: paymentId,
      status,
      reference_id: input.reference_id ?? existing.reference_id,
    });
  });

  return db.prepare('SELECT * FROM onboarding_payments WHERE id = ?').get(paymentId);
}

export function getPlatformSettings(): Record<string, string> {
  const rows = getDatabase().prepare('SELECT key, value FROM platform_settings').all() as {
    key: string;
    value: string;
  }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function updatePlatformSettings(input: Record<string, unknown>, actorId: string) {
  const allowedKeys = [
    'platform_name',
    'platform_tagline',
    'platform_logo',
    'onboarding_fee_inr',
    'support_email',
    'support_phone',
    'default_currency',
  ];
  const db = getDatabase();
  const ts = now();
  withTxn(() => {
    const stmt = db.prepare(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    for (const key of allowedKeys) {
      if (input[key] !== undefined) {
        stmt.run(key, String(input[key] ?? '').trim(), ts);
      }
    }
    recordPlatformAudit(actorId, 'platform_settings.updated', null, {
      keys: Object.keys(input).filter((k) => allowedKeys.includes(k)),
    });
  });
  return getPlatformSettings();
}

export function listPlatformActivity(limit = 50) {
  return getDatabase()
    .prepare(
      `SELECT l.id, l.actor_id, u.name AS actor_name, u.email AS actor_email,
              l.action, l.cafe_id, c.name AS cafe_name, l.details_json, l.created_at
       FROM platform_audit_logs l
       LEFT JOIN cafes c ON c.id = l.cafe_id
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.created_at DESC
       LIMIT ?`,
    )
    .all(Math.max(1, Math.min(200, limit)));
}

export function softDeleteCafe(cafeId: string, actorId: string, reasonInput?: unknown) {
  const db = getDatabase();
  const existing = db.prepare('SELECT id, slug, name, deleted_at FROM cafes WHERE id = ?').get(cafeId) as
    | { id: string; slug: string; name: string; deleted_at: string | null }
    | undefined;
  if (!existing) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');
  if (existing.deleted_at) return getCafeDetail(cafeId);

  const reason = typeof reasonInput === 'string' && reasonInput.trim() ? reasonInput.trim() : null;
  const ts = now();
  withTxn(() => {
    db.prepare(
      `UPDATE cafes
       SET status = 'inactive', deleted_at = ?, deleted_by = ?, deletion_reason = ?, updated_at = ?
       WHERE id = ?`,
    ).run(ts, actorId, reason, ts, cafeId);
    db.prepare(`UPDATE users SET tokens_valid_after = ? WHERE cafe_id = ?`).run(ts, cafeId);
    recordPlatformAudit(actorId, 'cafe.soft_deleted', cafeId, { slug: existing.slug, reason });
  });
  return getCafeDetail(cafeId);
}

export function restoreCafe(cafeId: string, actorId: string) {
  const db = getDatabase();
  const existing = db.prepare('SELECT id, slug, deleted_at FROM cafes WHERE id = ?').get(cafeId) as
    | { id: string; slug: string; deleted_at: string | null }
    | undefined;
  if (!existing) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');

  const ts = now();
  withTxn(() => {
    db.prepare(
      `UPDATE cafes
       SET status = 'active', deleted_at = NULL, deleted_by = NULL, deletion_reason = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(ts, cafeId);
    recordPlatformAudit(actorId, 'cafe.restored', cafeId, { slug: existing.slug });
  });
  return getCafeDetail(cafeId);
}

export async function permanentlyDeleteCafe(
  cafeId: string,
  actorId: string,
  confirmSlugInput: unknown,
  adminPasswordInput: unknown,
) {
  const confirmSlug = typeof confirmSlugInput === 'string' ? confirmSlugInput.trim() : '';
  const adminPassword = typeof adminPasswordInput === 'string' ? adminPasswordInput : '';
  if (!confirmSlug || !adminPassword) {
    throw new SuperAdminError(
      400,
      'confirmation_required',
      'confirm_slug and Super Admin password are required',
    );
  }

  const db = getDatabase();
  const cafe = db.prepare('SELECT id, slug, name, deleted_at FROM cafes WHERE id = ?').get(cafeId) as
    | { id: string; slug: string; name: string; deleted_at: string | null }
    | undefined;
  if (!cafe) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');
  if (confirmSlug !== cafe.slug) {
    throw new SuperAdminError(400, 'slug_mismatch', 'Confirmation slug does not match cafe slug');
  }
  if (!cafe.deleted_at) {
    throw new SuperAdminError(
      409,
      'soft_delete_required',
      'Cafe must be soft-deleted before permanent deletion',
    );
  }

  const admin = db
    .prepare('SELECT id, password FROM users WHERE id = ? AND is_super_admin = 1 AND is_active = 1')
    .get(actorId) as { id: string; password: string } | undefined;
  const ok = admin ? await bcrypt.compare(adminPassword, admin.password).catch(() => false) : false;
  if (!ok) {
    throw new SuperAdminError(403, 'invalid_password', 'Super Admin password verification failed');
  }

  const purgeTables = [
    'order_items',
    'bills',
    'refunds',
    'orders',
    'channel_orders',
    'table_assists',
    'table_qr_codes',
    'tables',
    'products',
    'categories',
    'addon_groups',
    'customers',
    'expenses',
    'supplies',
    'cafe_settings',
    'onboarding_payments',
    'support_access_grants',
    'support_access_requests',
    'users',
  ];

  withTxn(() => {
    db.pragma('foreign_keys = OFF');
    try {
      for (const table of purgeTables) {
        const exists = db
          .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
          .get(table);
        if (!exists) continue;
        db.prepare(`DELETE FROM ${table} WHERE cafe_id = ?`).run(cafeId);
      }
      db.prepare(`DELETE FROM cafes WHERE id = ?`).run(cafeId);
    } finally {
      db.pragma('foreign_keys = ON');
    }
    recordPlatformAudit(actorId, 'cafe.permanently_deleted', null, {
      deleted_cafe_id: cafeId,
      slug: cafe.slug,
      name: cafe.name,
    });
  });

  return { deleted: true, cafe_id: cafeId, slug: cafe.slug };
}
