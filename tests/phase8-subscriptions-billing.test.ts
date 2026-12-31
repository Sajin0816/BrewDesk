import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase8-'));
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => tmpDir, getVersion: () => 'test' } };
  }
  return originalLoad.apply(this, arguments as unknown as [string, unknown, boolean]);
};

async function main(): Promise<void> {
  process.env.FLO_USER_DATA_DIR = tmpDir;
  process.env.BILLING_WEBHOOK_SECRET = 'phase8-webhook-secret';

  const express = require('express');
  const request = require('supertest');
  const { initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require('../main/db');
  const { requireAuth } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { createCafe } = require('../main/services/super-admin');
  const {
    hasCafeFeature,
    sweepExpiredSubscriptions,
  } = require('../main/services/subscriptions');

  try {
    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    const saId = 'sa-phase8-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Sub Cafe A',
        owner_name: 'Owner A',
        owner_email: 'owner-a@phase8.test',
        owner_password: 'PassAlpha123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    const saLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' });
    assert.equal(saLogin.status, 200);
    const tokSA = saLogin.body.access_token as string;

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner-a@phase8.test', password: 'PassAlpha123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(loginA.status, 200);
    const tokA = loginA.body.access_token as string;

    // 1. Public plans endpoint
    const plansRes = await request(app).get('/api/subscriptions/plans');
    assert.equal(plansRes.status, 200);
    assert.ok(plansRes.body.plans.length >= 3);

    // 2. Super Admin creates a capped plan & starts trial for Cafe A
    const createPlanRes = await request(app)
      .post('/api/super-admin/plans')
      .set('Authorization', `Bearer ${tokSA}`)
      .send({
        code: 'micro',
        name: 'Micro',
        monthly_price_inr: 499,
        annual_price_inr: 4990,
        trial_days: 7,
        max_tables: 2,
        max_staff: 2,
        max_products: 1,
        features: { qr_ordering: true, custom_domain: false },
      });
    assert.equal(createPlanRes.status, 201);

    const assignTrialRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/subscription`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ action: 'trial', plan_code: 'micro' });
    assert.equal(assignTrialRes.status, 200);
    assert.equal(assignTrialRes.body.subscription.status, 'trialing');
    assert.equal(hasCafeFeature(cafeA.cafe.id, 'custom_domain'), false);
    assert.equal(hasCafeFeature(cafeA.cafe.id, 'qr_ordering'), true);

    // 3. Plan limit enforcement (Cafe A already has 2 tables -> 3rd table blocked)
    const tableBlocked = await request(app)
      .post('/api/tables')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ number: 'T3', capacity: 4 });
    assert.equal(tableBlocked.status, 403);
    assert.equal(tableBlocked.body.code, 'plan_limit_reached');

    // Product limit: max_products = 1
    const catId = 'cat-phase8-1';
    db.prepare(
      `INSERT INTO categories (id, name, sort_order, is_active, cafe_id) VALUES (?, 'Coffee', 1, 1, ?)`,
    ).run(catId, cafeA.cafe.id);

    const prod1 = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Espresso', price: 120, category_id: catId });
    assert.equal(prod1.status, 201);

    const prod2Blocked = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Latte', price: 160, category_id: catId });
    assert.equal(prod2Blocked.status, 403);
    assert.equal(prod2Blocked.body.code, 'plan_limit_reached');

    // 4. Owner upgrades to Pro annual -> limits expand
    const upgradeRes = await request(app)
      .post('/api/subscriptions/change-plan')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ plan_code: 'pro', billing_cycle: 'annual' });
    assert.equal(upgradeRes.status, 200);
    assert.equal(upgradeRes.body.subscription.status, 'active');
    assert.equal(upgradeRes.body.invoice.amount_inr, 24990);
    assert.equal(hasCafeFeature(cafeA.cafe.id, 'custom_domain'), true);

    const tableAllowed = await request(app)
      .post('/api/tables')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ number: 'T3', capacity: 4 });
    assert.equal(tableAllowed.status, 201);

    // 5. Webhook signature verification & idempotency
    const badSig = await request(app)
      .post('/api/subscriptions/webhook')
      .set('x-billing-signature', 'bad-signature')
      .send({ event_id: 'evt-1', event_type: 'invoice.payment_failed', cafe_id: cafeA.cafe.id });
    assert.equal(badSig.status, 401);

    const failBody = {
      event_id: 'evt-fail-1',
      event_type: 'invoice.payment_failed',
      cafe_id: cafeA.cafe.id,
      amount_inr: 24990,
      grace_days: 7,
    };
    const failSig = createHmac('sha256', 'phase8-webhook-secret')
      .update(JSON.stringify(failBody))
      .digest('hex');

    const failRes = await request(app)
      .post('/api/subscriptions/webhook')
      .set('x-billing-signature', failSig)
      .send(failBody);
    assert.equal(failRes.status, 201);
    assert.equal(failRes.body.status, 'past_due');

    // Duplicate event_id is idempotent
    const dupRes = await request(app)
      .post('/api/subscriptions/webhook')
      .set('x-billing-signature', failSig)
      .send(failBody);
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.duplicate, true);

    // Valid renewal restores active status
    const paidBody = {
      event_id: 'evt-paid-1',
      event_type: 'invoice.paid',
      cafe_id: cafeA.cafe.id,
      plan_id: 'plan-pro',
      billing_cycle: 'annual',
    };
    const paidSig = createHmac('sha256', 'phase8-webhook-secret')
      .update(JSON.stringify(paidBody))
      .digest('hex');
    const paidRes = await request(app)
      .post('/api/subscriptions/webhook')
      .set('x-billing-signature', paidSig)
      .send(paidBody);
    assert.equal(paidRes.status, 201);
    assert.equal(paidRes.body.status, 'active');

    // 6. Expired grace period blocks new resources after sweep
    db.prepare(`UPDATE cafe_subscriptions SET status = 'past_due', grace_until = '2020-01-01 00:00:00' WHERE cafe_id = ?`).run(
      cafeA.cafe.id,
    );
    const swept = sweepExpiredSubscriptions();
    assert.equal(swept.expired, 1);

    const blockedAfterExpiry = await request(app)
      .post('/api/tables')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ number: 'T4', capacity: 4 });
    assert.equal(blockedAfterExpiry.status, 403);
    assert.equal(blockedAfterExpiry.body.code, 'subscription_inactive');

    console.log('✅ phase8-subscriptions-billing.test.ts: ALL PHASE 8 CHECKS PASSED');
  } finally {
    delete process.env.BILLING_WEBHOOK_SECRET;
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ phase8-subscriptions-billing.test.ts FAILED:', err);
  process.exit(1);
});
