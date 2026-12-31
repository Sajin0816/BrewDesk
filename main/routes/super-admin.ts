/**
 * BrewDesk Super Admin API routes.
 * Every endpoint requires isSuperAdmin === true from verified server-side tenant context.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import expressRateLimit from 'express-rate-limit';
import { asyncHandler } from '../middleware/async-handler';
import { seedDailyGrindDemoCafe } from '../services/demo-cafe-seed';
import {
  SuperAdminError,
  createCafe,
  getCafeDetail,
  getPlatformOverview,
  getPlatformSettings,
  listCafes,
  listOnboardingPayments,
  listPlatformActivity,
  listPlatformUsers,
  permanentlyDeleteCafe,
  recordPlatformAudit,
  restoreCafe,
  setCafeStatus,
  softDeleteCafe,
  updateCafe,
  updateOnboardingPayment,
  updatePlatformSettings,
} from '../services/super-admin';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getDatabase } from '../db';
import { authRateLimit } from '../middleware/security';
import { getJWTSecret } from '../security/jwt-secret';
import {
  findSuperAdminLoginUser,
  getTenantContext,
  resolveUserCafeSnapshot,
} from '../services/tenant-context';
import {
  listAdminSupportAccess,
  requestSupportAccess,
} from '../services/support-access';

const router = Router();

const limit = expressRateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: true,
  legacyHeaders: false,
});

function requireSuperAdmin(_req: Request, res: Response, next: NextFunction): void {
  const ctx = getTenantContext();
  if (!ctx?.isSuperAdmin) {
    res.status(403).json({ error: 'Super Admin access required' });
    return;
  }
  next();
}

function handle(work: (req: Request, res: Response) => unknown) {
  return asyncHandler(async (req: Request, res: Response) => {
    try {
      const body = await work(req, res);
      if (!res.headersSent) res.json(body);
    } catch (error) {
      if (error instanceof SuperAdminError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      console.error('[API] Super Admin request failed:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

router.use(limit, requireSuperAdmin);

router.get('/overview', handle(() => getPlatformOverview()));

router.get(
  '/cafes',
  handle((req) => ({
    cafes: listCafes({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      paymentStatus:
        typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
    }),
  })),
);

router.post(
  '/cafes',
  handle(async (req, res) => {
    const actorId = getTenantContext()!.userId;
    const detail = await createCafe((req.body ?? {}) as Record<string, unknown>, actorId);
    res.status(201).json(detail);
  }),
);

router.get(
  '/cafes/:id',
  handle((req) => getCafeDetail(String(req.params.id))),
);

router.put(
  '/cafes/:id',
  handle((req) =>
    updateCafe(
      String(req.params.id),
      (req.body ?? {}) as Record<string, unknown>,
      getTenantContext()!.userId,
    ),
  ),
);

router.post(
  '/cafes/:id/status',
  handle((req) =>
    setCafeStatus(String(req.params.id), req.body?.status, getTenantContext()!.userId),
  ),
);

router.post(
  '/cafes/:id/soft-delete',
  handle((req) =>
    softDeleteCafe(String(req.params.id), getTenantContext()!.userId, req.body?.reason),
  ),
);

router.post(
  '/cafes/:id/restore',
  handle((req) => restoreCafe(String(req.params.id), getTenantContext()!.userId)),
);

router.delete(
  '/cafes/:id',
  handle((req) =>
    permanentlyDeleteCafe(
      String(req.params.id),
      getTenantContext()!.userId,
      req.body?.confirm_slug,
      req.body?.password,
    ),
  ),
);

router.get('/payments', handle(() => listOnboardingPayments()));

router.put(
  '/payments/:id',
  handle((req) => ({
    payment: updateOnboardingPayment(
      String(req.params.id),
      (req.body ?? {}) as Record<string, unknown>,
      getTenantContext()!.userId,
    ),
  })),
);

router.get('/settings', handle(() => ({ settings: getPlatformSettings() })));

router.put(
  '/settings',
  handle((req) => ({
    settings: updatePlatformSettings(
      (req.body ?? {}) as Record<string, unknown>,
      getTenantContext()!.userId,
    ),
  })),
);

router.get(
  '/activity',
  handle((req) => ({
    activity: listPlatformActivity(Number(req.query.limit) || 50),
  })),
);

router.get('/users', handle(() => ({ users: listPlatformUsers() })));

router.get(
  '/support-access',
  handle(() => listAdminSupportAccess(getTenantContext()!.userId)),
);

router.post(
  '/cafes/:id/support-access',
  handle((req, res) => {
    const reqRecord = requestSupportAccess(
      getTenantContext()!.userId,
      String(req.params.id),
      req.body?.reason,
      req.body?.scope,
      req.body?.duration_minutes,
    );
    res.status(201).json({ request: reqRecord });
  }),
);

router.post(
  '/demo/seed-daily-grind',
  handle(async (req) => {
    const ownerPassword =
      typeof req.body?.owner_password === 'string' ? req.body.owner_password : undefined;
    return seedDailyGrindDemoCafe({
      actorId: getTenantContext()!.userId,
      ownerPassword,
    });
  }),
);

export const superAdminRoutes = router;

export const superAdminAuthRoutes = Router();
superAdminAuthRoutes.post(
  '/login',
  authRateLimit({ max: 60 }),
  asyncHandler(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password required' });
      return;
    }
    const db = getDatabase();
    const user = await findSuperAdminLoginUser(db, email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 8 * 3600;
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role, remember: false, jti: randomUUID(), iat, exp },
      getJWTSecret(),
    );
    const cafeSnap = resolveUserCafeSnapshot(db, String(user.id));
    recordPlatformAudit(String(user.id), 'super_admin.login', null, { email: user.email });
    res.json({
      access_token: token,
      token_type: 'bearer',
      expires_in: 8 * 3600,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, is_super_admin: true },
      tenants: [{ id: 1, business_name: 'BrewDesk Platform', business_type: 'platform', role: user.role, ...cafeSnap }],
    });
  }),
);
