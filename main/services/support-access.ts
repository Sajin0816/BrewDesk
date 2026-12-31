/**
 * Owner-controlled Support Access service (Phase 3).
 * Super Admin access to a cafe's operational data requires explicit owner approval,
 * has a strict expiry time, can be revoked immediately, and is fully audited.
 */
import { randomUUID } from 'node:crypto';
import { getDatabase, now, withTxn } from '../db';
import { recordPlatformAudit, SuperAdminError } from './super-admin';

export const SUPPORT_SCOPES = ['read_only', 'full_support'] as const;
export type SupportScope = (typeof SUPPORT_SCOPES)[number];

export interface ActiveSupportGrant {
  id: string;
  cafe_id: string;
  scope: SupportScope;
  expires_at: string;
}

export function requestSupportAccess(
  adminUserId: string,
  cafeId: string,
  reasonInput: unknown,
  scopeInput: unknown,
  durationInput: unknown,
) {
  const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
  if (reason.length < 4) {
    throw new SuperAdminError(400, 'invalid_reason', 'Support reason must be at least 4 characters');
  }
  const scope: SupportScope = (SUPPORT_SCOPES as readonly unknown[]).includes(scopeInput)
    ? (scopeInput as SupportScope)
    : 'read_only';
  const durationMinutes = Math.max(5, Math.min(1440, Math.round(Number(durationInput) || 60)));

  const db = getDatabase();
  const cafe = db.prepare('SELECT id, name FROM cafes WHERE id = ?').get(cafeId) as
    | { id: string; name: string }
    | undefined;
  if (!cafe) throw new SuperAdminError(404, 'cafe_not_found', 'Cafe not found');

  const id = randomUUID();
  const ts = now();
  withTxn(() => {
    db.prepare(
      `INSERT INTO support_access_requests
         (id, cafe_id, requested_by, reason, scope, duration_minutes, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(id, cafeId, adminUserId, reason, scope, durationMinutes, ts);

    recordPlatformAudit(adminUserId, 'support_access.requested', cafeId, {
      request_id: id,
      scope,
      duration_minutes: durationMinutes,
      reason,
    });
  });

  return db.prepare('SELECT * FROM support_access_requests WHERE id = ?').get(id);
}

export function listCafeSupportAccess(cafeId: string) {
  const db = getDatabase();
  const requests = db
    .prepare(
      `SELECT r.*, u.name AS requested_by_name, u.email AS requested_by_email
       FROM support_access_requests r
       LEFT JOIN users u ON u.id = r.requested_by
       WHERE r.cafe_id = ?
       ORDER BY r.created_at DESC
       LIMIT 50`,
    )
    .all(cafeId);

  const grants = db
    .prepare(
      `SELECT g.*, u.name AS admin_name, u.email AS admin_email
       FROM support_access_grants g
       LEFT JOIN users u ON u.id = g.admin_user_id
       WHERE g.cafe_id = ?
       ORDER BY g.created_at DESC
       LIMIT 50`,
    )
    .all(cafeId);

  return { requests, grants };
}

export function listAdminSupportAccess(adminUserId: string) {
  const db = getDatabase();
  const requests = db
    .prepare(
      `SELECT r.*, c.name AS cafe_name, c.slug AS cafe_slug
       FROM support_access_requests r
       JOIN cafes c ON c.id = r.cafe_id
       WHERE r.requested_by = ?
       ORDER BY r.created_at DESC
       LIMIT 50`,
    )
    .all(adminUserId);

  const grants = db
    .prepare(
      `SELECT g.*, c.name AS cafe_name, c.slug AS cafe_slug
       FROM support_access_grants g
       JOIN cafes c ON c.id = g.cafe_id
       WHERE g.admin_user_id = ?
       ORDER BY g.created_at DESC
       LIMIT 50`,
    )
    .all(adminUserId);

  return { requests, grants };
}

export function approveSupportRequest(
  cafeId: string,
  requestId: string,
  ownerUserId: string,
  durationOverride?: unknown,
) {
  const db = getDatabase();
  const reqRow = db
    .prepare('SELECT * FROM support_access_requests WHERE id = ? AND cafe_id = ?')
    .get(requestId, cafeId) as
    | {
        id: string;
        cafe_id: string;
        requested_by: string;
        reason: string;
        scope: SupportScope;
        duration_minutes: number;
        status: string;
      }
    | undefined;
  if (!reqRow) throw new SuperAdminError(404, 'request_not_found', 'Support request not found');
  if (reqRow.status !== 'pending') {
    throw new SuperAdminError(409, 'request_already_reviewed', 'Support request was already reviewed');
  }

  const minutes = Math.max(
    5,
    Math.min(1440, Math.round(Number(durationOverride) || reqRow.duration_minutes || 60)),
  );
  const startsAt = new Date();
  const expiresAt = new Date(startsAt.getTime() + minutes * 60_000);
  const startsIso = startsAt.toISOString();
  const expiresIso = expiresAt.toISOString();
  const grantId = randomUUID();
  const ts = now();

  withTxn(() => {
    db.prepare(
      `UPDATE support_access_requests
       SET status = 'approved', reviewed_by = ?, reviewed_at = ?
       WHERE id = ? AND cafe_id = ?`,
    ).run(ownerUserId, ts, requestId, cafeId);

    db.prepare(
      `INSERT INTO support_access_grants
         (id, request_id, cafe_id, admin_user_id, approved_by, reason, scope, starts_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      grantId,
      requestId,
      cafeId,
      reqRow.requested_by,
      ownerUserId,
      reqRow.reason,
      reqRow.scope,
      startsIso,
      expiresIso,
      ts,
    );

    recordPlatformAudit(ownerUserId, 'support_access.approved', cafeId, {
      request_id: requestId,
      grant_id: grantId,
      admin_user_id: reqRow.requested_by,
      scope: reqRow.scope,
      expires_at: expiresIso,
    });
  });

  return db.prepare('SELECT * FROM support_access_grants WHERE id = ?').get(grantId);
}

export function rejectSupportRequest(cafeId: string, requestId: string, ownerUserId: string) {
  const db = getDatabase();
  const reqRow = db
    .prepare('SELECT id, status, requested_by FROM support_access_requests WHERE id = ? AND cafe_id = ?')
    .get(requestId, cafeId) as { id: string; status: string; requested_by: string } | undefined;
  if (!reqRow) throw new SuperAdminError(404, 'request_not_found', 'Support request not found');
  if (reqRow.status !== 'pending') {
    throw new SuperAdminError(409, 'request_already_reviewed', 'Support request was already reviewed');
  }

  const ts = now();
  withTxn(() => {
    db.prepare(
      `UPDATE support_access_requests
       SET status = 'rejected', reviewed_by = ?, reviewed_at = ?
       WHERE id = ? AND cafe_id = ?`,
    ).run(ownerUserId, ts, requestId, cafeId);

    recordPlatformAudit(ownerUserId, 'support_access.rejected', cafeId, {
      request_id: requestId,
      admin_user_id: reqRow.requested_by,
    });
  });

  return db.prepare('SELECT * FROM support_access_requests WHERE id = ?').get(requestId);
}

export function revokeSupportGrant(cafeId: string, grantId: string, ownerUserId: string) {
  const db = getDatabase();
  const grant = db
    .prepare('SELECT id, admin_user_id, revoked_at FROM support_access_grants WHERE id = ? AND cafe_id = ?')
    .get(grantId, cafeId) as
    | { id: string; admin_user_id: string; revoked_at: string | null }
    | undefined;
  if (!grant) throw new SuperAdminError(404, 'grant_not_found', 'Support grant not found');
  if (grant.revoked_at) return db.prepare('SELECT * FROM support_access_grants WHERE id = ?').get(grantId);

  const ts = now();
  withTxn(() => {
    db.prepare(
      `UPDATE support_access_grants SET revoked_at = ?, revoked_by = ? WHERE id = ? AND cafe_id = ?`,
    ).run(ts, ownerUserId, grantId, cafeId);

    recordPlatformAudit(ownerUserId, 'support_access.revoked', cafeId, {
      grant_id: grantId,
      admin_user_id: grant.admin_user_id,
    });
  });

  return db.prepare('SELECT * FROM support_access_grants WHERE id = ?').get(grantId);
}

export function resolveActiveSupportGrant(
  adminUserId: string,
  grantId: string,
): ActiveSupportGrant | null {
  if (!grantId || !adminUserId) return null;
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT id, cafe_id, scope, expires_at, revoked_at
       FROM support_access_grants
       WHERE id = ? AND admin_user_id = ?`,
    )
    .get(grantId, adminUserId) as
    | { id: string; cafe_id: string; scope: SupportScope; expires_at: string; revoked_at: string | null }
    | undefined;
  if (!row || row.revoked_at) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  return {
    id: row.id,
    cafe_id: row.cafe_id,
    scope: row.scope,
    expires_at: row.expires_at,
  };
}

export function recordSupportGrantAction(
  grantId: string,
  cafeId: string,
  adminUserId: string,
  method: string,
  path: string,
): void {
  try {
    recordPlatformAudit(adminUserId, 'support_access.action', cafeId, {
      grant_id: grantId,
      method,
      path,
    });
  } catch {
    // Non-fatal audit fallback
  }
}
