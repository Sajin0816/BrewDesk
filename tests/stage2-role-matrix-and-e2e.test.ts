import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-stage2-'));
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return {
      app: { isPackaged: true, getPath: () => tmpDir, getVersion: () => 'test' },
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: (v: string) => Buffer.from(v, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8'),
      },
    };
  }
  return originalLoad.apply(this, arguments as unknown as [string, unknown, boolean]);
};

async function main(): Promise<void> {
  process.env.FLO_USER_DATA_DIR = tmpDir;
  const express = require('express');
  const request = require('supertest');
  const { initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require('../main/db');
  const { requireAuth } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { getJWTSecret } = require('../main/security/jwt-secret');

  try {
    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
      kds_enabled: 'true',
    });
    const db = getDatabase();

    // 1. Seed Super Admin
    const saId = 'sa-stage2';
    const saPass = 'SuperAdmin2026!';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@stage2.test', await bcrypt.hash(saPass, 4), 'Platform Owner', now());

    const app = express();
    app.use(express.json());
    app.use((req: any, res: any, next: any) =>
      req.path.startsWith('/api/public/menu') ? next() : requireAuth(req, res, next),
    );
    registerRoutes(app);

    // Super Admin login
    const saLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'sa@stage2.test', password: saPass });
    assert.equal(saLogin.status, 200);
    const saTok = saLogin.body.access_token as string;

    // 2. Onboarding: Super Admin creates Cafe A & Cafe B + assigns subscription
    const createA = await request(app)
      .post('/api/super-admin/cafes')
      .set('Authorization', `Bearer ${saTok}`)
      .send({
        name: 'Stage2 Cafe A',
        slug: 'stage2-cafe-a',
        owner_name: 'Owner A',
        owner_email: 'owner-a@stage2.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 3,
        status: 'active',
      });
    assert.equal(createA.status, 201);
    const cafeAId = createA.body.cafe.id as string;

    const createB = await request(app)
      .post('/api/super-admin/cafes')
      .set('Authorization', `Bearer ${saTok}`)
      .send({
        name: 'Stage2 Cafe B',
        slug: 'stage2-cafe-b',
        owner_name: 'Owner B',
        owner_email: 'owner-b@stage2.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      });
    assert.equal(createB.status, 201);
    const cafeBId = createB.body.cafe.id as string;

    // Subscription plans check
    const plansRes = await request(app)
      .get('/api/super-admin/plans')
      .set('Authorization', `Bearer ${saTok}`);
    assert.equal(plansRes.status, 200);
    assert.ok((plansRes.body.plans ?? []).length >= 1, 'Subscription plans exist');
    const firstPlanId = plansRes.body.plans[0].id;
    const assignSubRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeAId}/subscription`)
      .set('Authorization', `Bearer ${saTok}`)
      .send({ action: 'assign', plan_id: firstPlanId, billing_cycle: 'monthly' });
    assert.equal(assignSubRes.status, 200);

    // Seed Server & Chef in Cafe A
    const staffPassHash = await bcrypt.hash('StaffPass123!', 4);
    db.prepare(
      `INSERT INTO users (id, cafe_id, email, password, name, role, is_active, is_super_admin, created_at)
       VALUES ('srv-a-2', ?, 'server-a@stage2.test', ?, 'Server A', 'server', 1, 0, ?),
              ('chf-a-2', ?, 'chef-a@stage2.test', ?, 'Chef A', 'chef', 1, 0, ?)`,
    ).run(cafeAId, staffPassHash, now(), cafeAId, staffPassHash, now());

    const loginCafe = async (email: string, password: string, slug: string) => {
      const r = await request(app)
        .post('/api/auth/login')
        .send({ email, password, cafe_slug: slug });
      assert.equal(r.status, 200, `Login failed for ${email}: ${JSON.stringify(r.body)}`);
      return { token: r.body.access_token as string, userId: r.body.user.id as string };
    };

    const ownerALogin = await loginCafe('owner-a@stage2.test', 'OwnerPass123!', 'stage2-cafe-a');
    const ownerATok = ownerALogin.token;
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(
      await bcrypt.hash('2468', 4),
      ownerALogin.userId,
    );
    const serverATok = (await loginCafe('server-a@stage2.test', 'StaffPass123!', 'stage2-cafe-a')).token;
    const chefATok = (await loginCafe('chef-a@stage2.test', 'StaffPass123!', 'stage2-cafe-a')).token;
    const ownerBTok = (await loginCafe('owner-b@stage2.test', 'OwnerPass123!', 'stage2-cafe-b')).token;

    // Seed Category & Product with stock in Cafe A
    const catARes = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({ name: 'Coffee' });
    assert.equal(catARes.status, 201);
    const catAId = catARes.body.category.id;

    const prodARes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({
        name: 'Cappuccino',
        category_id: catAId,
        price: 200,
        track_inventory: true,
        stock_quantity: 10,
        requires_kitchen: true,
      });
    assert.equal(prodARes.status, 201);
    const prodAId = prodARes.body.product.id;

    // 3. Role x Feature API Authorization Matrix
    // Super Admin denied private cafe operations
    assert.equal((await request(app).get('/api/orders').set('Authorization', `Bearer ${saTok}`)).status, 403);
    assert.equal((await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${saTok}`)).status, 403);

    // Owner allowed analytics, staff, settings, menu, orders; denied super-admin
    assert.equal((await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${ownerATok}`)).status, 200);
    assert.equal((await request(app).get('/api/staff').set('Authorization', `Bearer ${ownerATok}`)).status, 200);
    assert.equal((await request(app).get('/api/subscriptions/current').set('Authorization', `Bearer ${ownerATok}`)).status, 200);
    assert.equal((await request(app).get('/api/super-admin/overview').set('Authorization', `Bearer ${ownerATok}`)).status, 403);

    // Server allowed orders/tables/menu; denied analytics, staff, settings, kitchen prep, super-admin
    assert.equal((await request(app).get('/api/orders').set('Authorization', `Bearer ${serverATok}`)).status, 200);
    assert.equal((await request(app).get('/api/tables').set('Authorization', `Bearer ${serverATok}`)).status, 200);
    assert.equal((await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${serverATok}`)).status, 403);
    assert.equal((await request(app).get('/api/staff').set('Authorization', `Bearer ${serverATok}`)).status, 403);
    assert.equal((await request(app).put('/api/settings/taxes_enabled').set('Authorization', `Bearer ${serverATok}`).send({ value: 'false' })).status, 403);
    assert.equal((await request(app).get('/api/super-admin/overview').set('Authorization', `Bearer ${serverATok}`)).status, 403);

    // Chef allowed KDS; denied analytics, staff, settings, super-admin
    const kdsRes = await request(app).get('/api/kitchen/orders').set('Authorization', `Bearer ${chefATok}`);
    assert.equal(kdsRes.status, 200, `KDS orders failed: ${kdsRes.status} ${JSON.stringify(kdsRes.body)}`);
    assert.equal((await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${chefATok}`)).status, 403);
    assert.equal((await request(app).get('/api/staff').set('Authorization', `Bearer ${chefATok}`)).status, 403);
    assert.equal((await request(app).get('/api/super-admin/overview').set('Authorization', `Bearer ${chefATok}`)).status, 403);

    // Public Customer menu allowed without auth token
    const pubMenu = await request(app).get('/api/public/menu?slug=stage2-cafe-a');
    assert.equal(pubMenu.status, 200);

    // 4. Full Order Lifecycle: Server creates -> Chef prepares & readies -> Server serves -> Owner bills with discount + split payment + refund -> Stock & Reports update
    const tableA = db.prepare('SELECT id FROM tables WHERE cafe_id = ? LIMIT 1').get(cafeAId) as { id: string };
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${serverATok}`)
      .send({
        table_id: tableA.id,
        type: 'dine_in',
        items: [{ product_id: prodAId, quantity: 2 }],
      });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.order.id;
    const itemId = orderRes.body.order.items[0].id;

    // Chef prepares & marks ready (Server denied from preparing)
    assert.equal(
      (await request(app).patch(`/api/order-items/${itemId}/status`).set('Authorization', `Bearer ${serverATok}`).send({ status: 'preparing' })).status,
      403,
    );
    assert.equal(
      (await request(app).patch(`/api/order-items/${itemId}/status`).set('Authorization', `Bearer ${chefATok}`).send({ status: 'preparing' })).status,
      200,
    );
    assert.equal(
      (await request(app).patch(`/api/order-items/${itemId}/status`).set('Authorization', `Bearer ${chefATok}`).send({ status: 'ready' })).status,
      200,
    );

    // Server marks served
    assert.equal(
      (await request(app).post(`/api/order-items/${itemId}/serve`).set('Authorization', `Bearer ${serverATok}`)).status,
      200,
    );

    // Owner applies 10% discount on order, then generates bill & split payment (200 * 2 = 400; 10% = 40 -> 360)
    const discRes = await request(app)
      .post(`/api/orders/${orderId}/discount`)
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({ discount_type: 'percentage', discount_value: 10 });
    assert.equal(discRes.status, 200, `Order discount failed: ${JSON.stringify(discRes.body)}`);

    const billRes = await request(app)
      .post('/api/bills/generate')
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({ order_id: orderId });
    assert.equal(billRes.status, 201, `Bill generate failed: ${JSON.stringify(billRes.body)}`);
    const billId = billRes.body.bill.id;
    const totalPayable = Number(billRes.body.bill.total);
    assert.equal(totalPayable, 360);

    const payRes = await request(app)
      .post(`/api/bills/${billId}/payments`)
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({
        payments: [
          { method: 'cash', amount: 200 },
          { method: 'card', amount: 160 },
        ],
      });
    assert.equal(payRes.status, 200, `Bill pay failed: ${JSON.stringify(payRes.body)}`);
    assert.equal(payRes.body.bill.payment_status, 'paid');

    // Stock decremented 10 -> 8 after bill settlement
    const prodAfterPay = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(prodAId) as { stock_quantity: number };
    assert.equal(prodAfterPay.stock_quantity, 8, 'Stock decremented after bill payment');

    // Partial refund
    const refundRes = await request(app)
      .post('/api/refunds')
      .set('Authorization', `Bearer ${ownerATok}`)
      .send({
        bill_id: billId,
        amount: 60,
        method: 'cash',
        reason: 'Partial goodwill refund',
        approver_id: ownerALogin.userId,
        override_pin: '2468',
      });
    assert.equal(refundRes.status, 201, `Refund failed: ${JSON.stringify(refundRes.body)}`);

    // Reports reflect order & net collection (360 - 60 = 300)
    const summaryRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${ownerATok}`);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.summary.orders.count >= 1);
    assert.equal(summaryRes.body.summary.bills.collected, 300);

    // Two-cafe isolation: Cafe B cannot see Cafe A's order, bill, or report totals
    assert.equal((await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${ownerBTok}`)).status, 404);
    assert.equal((await request(app).get(`/api/bills/${billId}`).set('Authorization', `Bearer ${ownerBTok}`)).status, 404);
    const summaryB = await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${ownerBTok}`);
    assert.equal(summaryB.status, 200);
    assert.equal(summaryB.body.summary.orders.count, 0);

    // 5. Logout revokes token; expired JWT returns 401
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${serverATok}`);
    assert.equal(logoutRes.status, 200);
    assert.equal(
      (await request(app).get('/api/orders').set('Authorization', `Bearer ${serverATok}`)).status,
      401,
    );

    const expiredToken = jwt.sign(
      { userId: 'srv-a-2', email: 'server-a@stage2.test', role: 'server', jti: 'exp-1' },
      getJWTSecret(),
      { expiresIn: -10 },
    );
    assert.equal(
      (await request(app).get('/api/orders').set('Authorization', `Bearer ${expiredToken}`)).status,
      401,
    );

    console.log('✅ stage2-role-matrix-and-e2e.test.ts: ALL CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ stage2-role-matrix-and-e2e.test.ts FAILED:', err);
  process.exit(1);
});
