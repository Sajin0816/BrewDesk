/**
 * Server-side tenant context propagated via AsyncLocalStorage.
 * Tenant membership is resolved strictly from authenticated DB user records,
 * never from client-supplied headers, query params, or request bodies.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

export interface TenantRequestContext {
  userId: string;
  role: string;
  cafeId: string | null;
  isSuperAdmin: boolean;
  supportGrantId?: string | null;
  supportGrantScope?: 'read_only' | 'full_support' | null;
}

const storage = new AsyncLocalStorage<TenantRequestContext>();

export function runWithTenantContext<T>(ctx: TenantRequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getTenantContext(): TenantRequestContext | null {
  return storage.getStore() ?? null;
}

export function requireTenantCafeId(): string {
  const ctx = storage.getStore();
  if (!ctx?.cafeId) {
    const err = new Error('Tenant cafe context is required') as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
  return ctx.cafeId;
}

export function cafeIdOrNull(): string | null {
  return storage.getStore()?.cafeId ?? null;
}

/** Verifies a client-supplied foreign-key ID belongs to the active cafe; throws 404 otherwise. */
export function assertTenantOwnership(
  db: Database.Database,
  table: GuardedTenantTable,
  id: unknown,
  label = 'Resource',
): void {
  const cafeId = cafeIdOrNull();
  if (!cafeId || id === undefined || id === null || id === '') return;
  const row = db
    .prepare(`SELECT cafe_id FROM ${table} WHERE id = ?`)
    .get(String(id)) as { cafe_id?: string | null } | undefined;
  if (!row || row.cafe_id !== cafeId) {
    throw Object.assign(new Error(`${label} not found`), { statusCode: 404 });
  }
}

export type GuardedTenantTable =
  | 'categories'
  | 'products'
  | 'addon_groups'
  | 'tables'
  | 'table_qr_codes'
  | 'orders'
  | 'bills'
  | 'customers'
  | 'expenses'
  | 'supplies'
  | 'coupons'
  | 'recipes'
  | 'kitchen_stations'
  | 'printers'
  | 'users';

/**
 * Blocks Super Admin accounts from accessing cafe operational endpoints by default.
 * Super Admin access to cafe data requires an explicit, time-limited support grant (Phase 3).
 */
export function rejectSuperAdminOperationalAccess(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const ctx = storage.getStore();
  if (ctx?.isSuperAdmin) {
    if (!ctx.supportGrantId || !ctx.cafeId) {
      res.status(403).json({
        error: 'Super Admin cannot access cafe operational data by default',
        code: 'super_admin_operational_forbidden',
      });
      return;
    }
    if (
      ctx.supportGrantScope === 'read_only' &&
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())
    ) {
      res.status(403).json({
        error: 'Support grant is read-only',
        code: 'support_grant_read_only',
      });
      return;
    }
  }
  next();
}

/**
 * Express middleware that prevents cross-tenant IDOR on /:id resource routes.
 * Returns generic 404 when the record does not belong to the caller's cafe (including NULL cafe_id).
 */
export function guardTenantResource(
  getDb: () => Database.Database,
  table: GuardedTenantTable,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ctx = storage.getStore();
    if (!ctx) {
      next();
      return;
    }
    if (ctx.isSuperAdmin && (!ctx.supportGrantId || !ctx.cafeId)) {
      res.status(403).json({
        error: 'Super Admin cannot access cafe operational data by default',
        code: 'super_admin_operational_forbidden',
      });
      return;
    }
    if (!ctx.cafeId) {
      res.status(403).json({ error: 'Tenant cafe context is required' });
      return;
    }
    const id = req.params.id;
    if (!id) {
      next();
      return;
    }
    const row = getDb()
      .prepare(`SELECT cafe_id FROM ${table} WHERE id = ?`)
      .get(id) as { cafe_id: string | null } | undefined;
    if (row && row.cafe_id !== ctx.cafeId) {
      res.status(404).json({ error: 'Resource not found' });
      return;
    }
    next();
  };
}

export function rejectHostedMultiTenantDbAccess(
  getDb: () => Database.Database,
) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const isHosted = process.env.BREWDESK_HOSTED === '1';
    const multiTenant =
      cafeIdOrNull() !== null &&
      ((getDb().prepare('SELECT COUNT(*) AS n FROM cafes').get() as { n: number })?.n ?? 0) > 1;
    if (isHosted || multiTenant) {
      res.status(403).json({
        error: 'Raw database operations are disabled for tenant accounts in multi-tenant mode',
        code: 'hosted_db_forbidden',
      });
      return;
    }
    next();
  };
}

export function resolveKdsClientTenant(
  db: Database.Database,
  userId: string,
): { allowed: boolean; cafeId: string | null } {
  const row = db
    .prepare('SELECT cafe_id, is_super_admin FROM users WHERE id = ?')
    .get(userId) as { cafe_id: string | null; is_super_admin?: number } | undefined;
  if (row?.is_super_admin === 1) return { allowed: false, cafeId: null };
  return { allowed: true, cafeId: row?.cafe_id ?? null };
}

export function resolveUserCafeSnapshot(
  db: Database.Database,
  userId: string,
): {
  cafe_id: string | null;
  is_super_admin: boolean;
  name?: string;
  slug?: string;
  currency?: string;
  status?: string;
} {
  try {
    const u = db.prepare('SELECT cafe_id, is_super_admin FROM users WHERE id = ?').get(userId) as
      | { cafe_id: string | null; is_super_admin?: number }
      | undefined;
    const isSuperAdmin = Boolean(u?.is_super_admin === 1);
    if (isSuperAdmin || !u?.cafe_id) return { cafe_id: null, is_super_admin: isSuperAdmin };
    const c = db
      .prepare('SELECT id, slug, name, currency, status FROM cafes WHERE id = ?')
      .get(u.cafe_id) as
      | { id: string; slug: string; name: string; currency: string; status: string }
      | undefined;
    return {
      cafe_id: c?.id ?? u.cafe_id,
      is_super_admin: isSuperAdmin,
      name: c?.name,
      slug: c?.slug,
      currency: c?.currency,
      status: c?.status,
    };
  } catch {
    return { cafe_id: null, is_super_admin: false };
  }
}

export async function findMatchingLoginUser(
  db: Database.Database,
  email: string,
  password: string,
  rawSlug?: unknown,
): Promise<{ user: any; passwordMatches: boolean }> {
  const slug = typeof rawSlug === 'string' && rawSlug.trim() ? rawSlug.trim().toLowerCase() : null;
  const candidates = slug
    ? (db
        .prepare(
          `SELECT u.* FROM users u JOIN cafes c ON c.id = u.cafe_id
           WHERE lower(trim(u.email)) = ? AND u.is_active = 1 AND u.is_super_admin = 0
             AND c.slug = ? AND c.deleted_at IS NULL`,
        )
        .all(email, slug) as Record<string, unknown>[])
    : (db
        .prepare('SELECT * FROM users WHERE lower(trim(email)) = ? AND is_active = 1')
        .all(email) as Record<string, unknown>[]);
  for (const candidate of candidates) {
    try {
      if (await bcrypt.compare(password, String(candidate.password ?? ''))) {
        return { user: candidate, passwordMatches: true };
      }
    } catch {
      // continue checking remaining candidates
    }
  }
  return { user: candidates[0] ?? null, passwordMatches: false };
}

export async function findSuperAdminLoginUser(
  db: Database.Database,
  email: string,
  password: string,
): Promise<any | null> {
  const user = db
    .prepare(
      'SELECT * FROM users WHERE lower(trim(email)) = ? AND is_active = 1 AND is_super_admin = 1 AND cafe_id IS NULL',
    )
    .get(email) as any;
  if (!user) return null;
  const ok = await bcrypt.compare(password, String(user.password || '')).catch(() => false);
  return ok ? user : null;
}

export function allocateScopedUniqueNumber(
  db: Database.Database,
  getNextSequence: (name: string, date: string) => number,
  sequence: string,
  bucket: string,
  table: 'orders' | 'bills',
  column: 'order_number' | 'bill_number',
  headParts: string[],
  maxDigits = 9,
): string {
  const cafeId = cafeIdOrNull();
  const scopedBucket = cafeId ? `${cafeId}:${bucket}` : bucket;
  const head = headParts.length ? `${headParts.join('-')}-` : '';
  const issued =
    table === 'bills'
      ? '(SELECT bill_number, cafe_id FROM bills UNION ALL SELECT bill_number, NULL AS cafe_id FROM retired_bill_numbers)'
      : table;
  const isIssued = cafeId
    ? db.prepare(`SELECT 1 FROM ${issued} WHERE COALESCE(cafe_id, ?) = ? AND ${column} = ?`)
    : db.prepare(`SELECT 1 FROM ${issued} WHERE ${column} = ?`);
  const highestIssued = cafeId
    ? db.prepare(`
        SELECT MAX(CAST(substr(${column}, ?) AS INTEGER)) AS highest FROM ${issued}
        WHERE cafe_id = ? AND ${column} GLOB ? AND substr(${column}, ?) NOT GLOB '*[^0-9]*'
          AND length(${column}) - ? <= ${maxDigits}
      `)
    : db.prepare(`
        SELECT MAX(CAST(substr(${column}, ?) AS INTEGER)) AS highest FROM ${issued}
        WHERE ${column} GLOB ? AND substr(${column}, ?) NOT GLOB '*[^0-9]*'
          AND length(${column}) - ? <= ${maxDigits}
      `);
  const liftCounter = db.prepare(
    'UPDATE sequences SET current_value = MAX(current_value, ?) WHERE name = ? AND date = ?',
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = head + String(getNextSequence(sequence, scopedBucket)).padStart(4, '0');
    if (!(cafeId ? isIssued.get(cafeId, cafeId, candidate) : isIssued.get(candidate))) return candidate;
    const row = (
      cafeId
        ? highestIssued.get(head.length + 1, cafeId, `${head}[0-9]*`, head.length + 1, head.length)
        : highestIssued.get(head.length + 1, `${head}[0-9]*`, head.length + 1, head.length)
    ) as { highest: number | null } | undefined;
    liftCounter.run(row?.highest ?? 0, sequence, scopedBucket);
  }
  throw new Error(`Could not allocate a unique ${column}`);
}
