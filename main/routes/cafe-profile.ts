/**
 * Tenant-scoped Cafe Owner profile, white-label branding, and cafe-only analytics routes.
 * Cafe ID is ALWAYS resolved from verified server-side tenant context (never from client input).
 */
import { Router, type Request, type Response } from 'express';
import { normalizeCafeBranding } from '../../shared/branding';
import { getDatabase, now } from '../db';
import { asyncHandler } from '../middleware/async-handler';
import { requireAnyPermission, requirePermission } from '../services/authorization';
import { getTenantContext, requireTenantCafeId } from '../services/tenant-context';
import {
  approveSupportRequest,
  listCafeSupportAccess,
  rejectSupportRequest,
  revokeSupportGrant,
} from '../services/support-access';
import { SuperAdminError } from '../services/super-admin';

const router = Router();

router.get(
  '/profile',
  requireAnyPermission(
    'settings.view',
    'dashboard.view',
    'orders.read',
    'kitchen.use',
    'server-app.use',
    'pos.use',
  ),
  asyncHandler(async (_req: Request, res: Response) => {
    const cafeId = requireTenantCafeId();
    const cafe = getDatabase().prepare('SELECT * FROM cafes WHERE id = ?').get(cafeId) as
      | Record<string, unknown>
      | undefined;
    if (!cafe) {
      res.status(404).json({ error: 'Cafe not found' });
      return;
    }
    res.json({
      cafe: {
        ...cafe,
        branding: normalizeCafeBranding(JSON.parse(String(cafe.branding_json || '{}'))),
      },
    });
  }),
);

router.put(
  '/profile',
  requirePermission('settings.manage'),
  asyncHandler(async (req: Request, res: Response) => {
    const cafeId = requireTenantCafeId();
    const db = getDatabase();
    const existing = db.prepare('SELECT * FROM cafes WHERE id = ?').get(cafeId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Cafe not found' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim()
        : String(existing.name);
    const branding = body.branding
      ? normalizeCafeBranding(body.branding)
      : normalizeCafeBranding(JSON.parse(String(existing.branding_json || '{}')));

    db.prepare(
      `UPDATE cafes SET
         name = ?, description = ?, location = ?, address = ?, phone = ?, email = ?,
         opening_hours = ?, currency = ?, branding_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      name,
      body.description !== undefined ? String(body.description ?? '').trim() || null : existing.description,
      body.location !== undefined ? String(body.location ?? '').trim() || null : existing.location,
      body.address !== undefined ? String(body.address ?? '').trim() || null : existing.address,
      body.phone !== undefined ? String(body.phone ?? '').trim() || null : existing.phone,
      body.email !== undefined ? String(body.email ?? '').trim() || null : existing.email,
      body.opening_hours !== undefined ? String(body.opening_hours ?? '').trim() || null : existing.opening_hours,
      typeof body.currency === 'string' && body.currency.trim() ? body.currency.trim() : existing.currency,
      JSON.stringify(branding),
      now(),
      cafeId,
    );

    const updated = db.prepare('SELECT * FROM cafes WHERE id = ?').get(cafeId) as Record<
      string,
      unknown
    >;
    res.json({
      cafe: {
        ...updated,
        branding: normalizeCafeBranding(JSON.parse(String(updated.branding_json || '{}'))),
      },
    });
  }),
);

router.get(
  '/analytics',
  requireAnyPermission('dashboard.view', 'reports.view'),
  asyncHandler(async (_req: Request, res: Response) => {
    const cafeId = requireTenantCafeId();
    const db = getDatabase();
    const todayPrefix = new Date().toISOString().slice(0, 10);

    const orderTotals = db
      .prepare(
        `SELECT
           COUNT(*) AS total_orders,
           SUM(CASE WHEN created_at LIKE ? THEN 1 ELSE 0 END) AS today_orders,
           COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total ELSE 0 END), 0) AS total_revenue,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
           SUM(CASE WHEN status = 'preparing' THEN 1 ELSE 0 END) AS preparing_orders,
           SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready_orders,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_orders
         FROM orders WHERE cafe_id = ?`,
      )
      .get(`${todayPrefix}%`, cafeId) as Record<string, number | null>;

    const counts = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM products WHERE cafe_id = ? AND deleted_at IS NULL) AS menu_items,
           (SELECT COUNT(*) FROM categories WHERE cafe_id = ? AND deleted_at IS NULL) AS categories,
           (SELECT COUNT(*) FROM tables WHERE cafe_id = ? AND is_active = 1) AS tables,
           (SELECT COUNT(*) FROM table_qr_codes WHERE cafe_id = ? AND enabled = 1) AS active_qr_codes,
           (SELECT COUNT(*) FROM channel_orders WHERE cafe_id = ? AND status = 'pending_review') AS pending_qr_orders`,
      )
      .get(cafeId, cafeId, cafeId, cafeId, cafeId) as Record<string, number | null>;

    const recentOrders = db
      .prepare(
        `SELECT o.id, o.order_number, t.number AS table_number, o.status, o.total, o.created_at
         FROM orders o
         LEFT JOIN tables t ON t.id = o.table_id
         WHERE o.cafe_id = ?
         ORDER BY o.created_at DESC
         LIMIT 8`,
      )
      .all(cafeId);

    res.json({
      orders: {
        total: Number(orderTotals?.total_orders ?? 0),
        today: Number(orderTotals?.today_orders ?? 0),
        revenue: Number(orderTotals?.total_revenue ?? 0),
        by_status: {
          pending: Number(orderTotals?.pending_orders ?? 0),
          preparing: Number(orderTotals?.preparing_orders ?? 0),
          ready: Number(orderTotals?.ready_orders ?? 0),
          completed: Number(orderTotals?.completed_orders ?? 0),
        },
      },
      counts,
      recent_orders: recentOrders,
    });
  }),
);

router.get(
  '/support-access',
  requirePermission('settings.manage'),
  asyncHandler(async (_req: Request, res: Response) => {
    res.json(listCafeSupportAccess(requireTenantCafeId()));
  }),
);

router.post(
  '/support-access/requests/:requestId/approve',
  requirePermission('settings.manage'),
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const grant = approveSupportRequest(
        requireTenantCafeId(),
        String(req.params.requestId),
        getTenantContext()!.userId,
        req.body?.duration_minutes,
      );
      res.status(201).json({ grant });
    } catch (error) {
      if (error instanceof SuperAdminError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      throw error;
    }
  }),
);

router.post(
  '/support-access/requests/:requestId/reject',
  requirePermission('settings.manage'),
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const request = rejectSupportRequest(
        requireTenantCafeId(),
        String(req.params.requestId),
        getTenantContext()!.userId,
      );
      res.json({ request });
    } catch (error) {
      if (error instanceof SuperAdminError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      throw error;
    }
  }),
);

router.post(
  '/support-access/grants/:grantId/revoke',
  requirePermission('settings.manage'),
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const grant = revokeSupportGrant(
        requireTenantCafeId(),
        String(req.params.grantId),
        getTenantContext()!.userId,
      );
      res.json({ grant });
    } catch (error) {
      if (error instanceof SuperAdminError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      throw error;
    }
  }),
);

export const cafeProfileRoutes = router;
