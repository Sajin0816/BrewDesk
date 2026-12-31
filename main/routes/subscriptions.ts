import { Router, type NextFunction, type Request, type Response } from 'express';
import { asyncHandler } from '../middleware/async-handler';
import { getTenantContext, requireTenantCafeId } from '../services/tenant-context';
import {
  SubscriptionError,
  cancelSubscription,
  changePlan,
  createPlan,
  getCafeSubscription,
  listPlans,
  processBillingWebhook,
  startTrial,
  updatePlan,
  verifyWebhookSignature,
} from '../services/subscriptions';

export const subscriptionRoutes = Router();
export const superAdminSubscriptionRoutes = Router();

function handleError(res: Response, error: unknown): void {
  if (error instanceof SubscriptionError) {
    res.status(error.statusCode).json({ error: error.message, code: error.code });
    return;
  }
  const errObj = error as { statusCode?: number; code?: string; message?: string } | null;
  if (errObj && typeof errObj.statusCode === 'number' && errObj.statusCode >= 400 && errObj.statusCode < 500) {
    res.status(errObj.statusCode).json({
      error: errObj.message || 'Forbidden',
      ...(errObj.code ? { code: errObj.code } : {}),
    });
    return;
  }
  console.error('[Subscriptions] Error:', error);
  res.status(500).json({ error: 'Internal server error' });
}

// Public plan catalog
subscriptionRoutes.get('/plans', (_req: Request, res: Response) => {
  res.json({ plans: listPlans(false) });
});

// Configurable HMAC-SHA256 verified billing webhook
subscriptionRoutes.post(
  '/webhook',
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const sig = req.header('x-billing-signature');
      const raw = JSON.stringify(req.body ?? {});
      if (!verifyWebhookSignature(raw, sig)) {
        res.status(401).json({ error: 'Invalid webhook signature', code: 'invalid_signature' });
        return;
      }
      const result = processBillingWebhook(req.body);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      handleError(res, error);
    }
  }),
);

// Tenant-scoped cafe owner routes
subscriptionRoutes.get('/current', (req: Request, res: Response) => {
  try {
    const cafeId = requireTenantCafeId();
    res.json(getCafeSubscription(cafeId));
  } catch (error) {
    handleError(res, error);
  }
});

subscriptionRoutes.post('/change-plan', (req: Request, res: Response) => {
  try {
    const cafeId = requireTenantCafeId();
    const user = (req as { user?: { role?: string } }).user;
    if (user?.role !== 'owner') {
      res.status(403).json({ error: 'Only the cafe owner can change subscription plans.' });
      return;
    }
    const planId = String(req.body?.plan_id || req.body?.plan_code || '').trim();
    const cycle = req.body?.billing_cycle === 'annual' ? 'annual' : 'monthly';
    if (!planId) {
      res.status(400).json({ error: 'plan_id is required' });
      return;
    }
    res.json(changePlan(cafeId, planId, cycle));
  } catch (error) {
    handleError(res, error);
  }
});

subscriptionRoutes.post('/cancel', (req: Request, res: Response) => {
  try {
    const cafeId = requireTenantCafeId();
    const user = (req as { user?: { role?: string } }).user;
    if (user?.role !== 'owner') {
      res.status(403).json({ error: 'Only the cafe owner can cancel subscriptions.' });
      return;
    }
    const subscription = cancelSubscription(cafeId, Boolean(req.body?.immediate));
    res.json({ subscription });
  } catch (error) {
    handleError(res, error);
  }
});

// Super Admin plan & cafe subscription routes
superAdminSubscriptionRoutes.use((_req: Request, res: Response, next: NextFunction) => {
  if (!getTenantContext()?.isSuperAdmin) {
    res.status(403).json({ error: 'Super Admin access required', code: 'super_admin_required' });
    return;
  }
  next();
});

superAdminSubscriptionRoutes.get('/plans', (_req: Request, res: Response) => {
  res.json({ plans: listPlans(true) });
});

superAdminSubscriptionRoutes.post('/plans', (req: Request, res: Response) => {
  try {
    const plan = createPlan(req.body);
    res.status(201).json({ plan });
  } catch (error) {
    handleError(res, error);
  }
});

superAdminSubscriptionRoutes.patch('/plans/:id', (req: Request, res: Response) => {
  try {
    const plan = updatePlan(String(req.params.id), req.body);
    res.json({ plan });
  } catch (error) {
    handleError(res, error);
  }
});

superAdminSubscriptionRoutes.post('/cafes/:id/subscription', (req: Request, res: Response) => {
  try {
    const cafeId = String(req.params.id);
    const action = String(req.body?.action || 'assign');
    const planId = String(req.body?.plan_id || req.body?.plan_code || 'plan-pro');
    if (action === 'trial') {
      res.json({ subscription: startTrial(cafeId, planId) });
      return;
    }
    const cycle = req.body?.billing_cycle === 'annual' ? 'annual' : 'monthly';
    res.json(changePlan(cafeId, planId, cycle, 'super_admin'));
  } catch (error) {
    handleError(res, error);
  }
});
