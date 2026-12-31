import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-e2e-'));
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
  const express = require('express');
  const request = require('supertest');
  const { initDatabase, closeDatabase, getDatabase, upsertSettings } = require('../main/db');
  const { requireAuth } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { seedDailyGrindDemoCafe } = require('../main/services/demo-cafe-seed');
  const { createCafe } = require('../main/services/super-admin');

  try {
    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    // 1. Seed The Daily Grind (Cafe A) + create Cafe B
    const demo = await seedDailyGrindDemoCafe({ ownerPassword: 'OwnerPass123!' });
    assert.equal(demo.created, true);
    assert.equal(demo.tables.length, 5);

    const cafeB = await createCafe(
      {
        name: 'Cafe B Test',
        location: 'Jaipur',
        owner_name: 'Cafe B Owner',
        owner_email: 'owner@cafeb.in',
        owner_password: 'CafeBPass123!',
        initial_tables: 2,
        payment_status: 'pending',
        status: 'active',
      },
      'system-qa',
    );

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 2. Owner of The Daily Grind logs in
    const ownerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: demo.owner_email, password: 'OwnerPass123!' });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.body.access_token as string;
    assert.ok(ownerToken);
    assert.equal(ownerLogin.body.tenants[0].slug, 'the-daily-grind');

    // Verify Owner cannot access Super Admin
    const saDenied = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(saDenied.status, 403);

    // 3. Owner updates Cappuccino price from ₹160 to ₹180
    const prodsRes = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(prodsRes.status, 200);
    const products = prodsRes.body.products as { id: string; name: string; price: number }[];
    const cappuccino = products.find((p) => p.name === 'Cappuccino');
    const sandwich = products.find((p) => p.name === 'Classic Veg Sandwich');
    assert.ok(cappuccino);
    assert.ok(sandwich);
    assert.equal(cappuccino.price, 160);

    const priceUpdate = await request(app)
      .put(`/api/products/${cappuccino.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ price: 180 });
    assert.equal(priceUpdate.status, 200);

    // 4. Customer scans Table 01 QR token & sees updated ₹180 price
    const table01 = demo.tables.find((t) => t.number === 'Table 01')!;
    const pubMenuRes = await request(app).get(`/api/public/menu?t=${table01.token}`);
    assert.equal(pubMenuRes.status, 200);
    assert.equal(pubMenuRes.body.table.label, 'Table 01');
    assert.equal(pubMenuRes.body.cafe.slug, 'the-daily-grind');
    const pubCap = pubMenuRes.body.menu.products.find((p: { id: string }) => p.id === cappuccino.id);
    assert.equal(pubCap.price, 180);

    // Customer quotes 2x Cappuccino (360) + 1x Sandwich (150) = 510
    const quoteRes = await request(app)
      .post('/api/public/menu/quote')
      .send({
        order_type: 'dine_in',
        items: [
          { product_id: cappuccino.id, quantity: 2 },
          { product_id: sandwich.id, quantity: 1 },
        ],
      });
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.body.subtotal, 510);

    // Customer places order
    const orderRes = await request(app)
      .post('/api/public/menu/order')
      .send({
        token: table01.token,
        customer_name: 'QA Customer',
        items: [
          { product_id: cappuccino.id, quantity: 2 },
          { product_id: sandwich.id, quantity: 1 },
        ],
      });
    if (orderRes.status !== 201) console.error('ORDER_RES:', orderRes.status, orderRes.body);
    assert.equal(orderRes.status, 201);
    const channelOrderId = orderRes.body.order.id as string;

    // 5. Owner creates Manager & Kitchen Chef accounts
    const mgrCreate = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'QA Manager',
        email: 'manager@dailygrind.in',
        password: 'ManagerPass123!',
        pin: '1234',
        role: 'manager',
      });
    assert.equal(mgrCreate.status, 201);

    const chefCreate = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'QA Chef',
        email: 'chef@dailygrind.in',
        password: 'ChefPass123!',
        role: 'chef',
      });
    assert.equal(chefCreate.status, 201);

    // Manager logs in & accepts customer QR order
    const mgrLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'manager@dailygrind.in', password: 'ManagerPass123!' });
    assert.equal(mgrLogin.status, 200);
    const mgrToken = mgrLogin.body.access_token as string;

    const inboxRes = await request(app)
      .get('/api/channel-orders?status=pending_review')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(inboxRes.status, 200);
    assert.ok(inboxRes.body.orders.some((o: { id: string }) => o.id === channelOrderId));

    const acceptRes = await request(app)
      .post(`/api/channel-orders/${channelOrderId}/accept`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({});
    assert.equal(acceptRes.status, 200);
    const posOrderId = acceptRes.body.order.order_id as string;
    assert.ok(posOrderId);

    // 6. Kitchen Chef logs in, cannot access financial reports, transitions order -> preparing -> ready
    const chefLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'chef@dailygrind.in', password: 'ChefPass123!' });
    assert.equal(chefLogin.status, 200);
    const chefToken = chefLogin.body.access_token as string;

    const chefReportsDenied = await request(app)
      .get('/api/reports/daily-stats')
      .set('Authorization', `Bearer ${chefToken}`);
    assert.equal(chefReportsDenied.status, 403);

    const prepRes = await request(app)
      .patch(`/api/orders/${posOrderId}/status`)
      .set('Authorization', `Bearer ${chefToken}`)
      .send({ status: 'preparing' });
    assert.equal(prepRes.status, 200);

    const readyRes = await request(app)
      .patch(`/api/orders/${posOrderId}/status`)
      .set('Authorization', `Bearer ${chefToken}`)
      .send({ status: 'ready' });
    assert.equal(readyRes.status, 200);

    // 7. Manager marks order completed & Owner checks analytics
    const compRes = await request(app)
      .patch(`/api/orders/${posOrderId}/status`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ status: 'completed', override_pin: '1234' });
    assert.equal(compRes.status, 200);

    const analyticsRes = await request(app)
      .get('/api/cafe/analytics')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.body.orders.total, 1);
    assert.equal(analyticsRes.body.orders.by_status.completed, 1);

    // 8. Cross-tenant isolation: Cafe B cannot see or touch The Daily Grind's resources
    const cafeBLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@cafeb.in', password: 'CafeBPass123!' });
    assert.equal(cafeBLogin.status, 200);
    const cafeBToken = cafeBLogin.body.access_token as string;

    const cafeBProds = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${cafeBToken}`);
    assert.equal(cafeBProds.status, 200);
    assert.equal(cafeBProds.body.products.length, 0);

    const idorProduct = await request(app)
      .put(`/api/products/${cappuccino.id}`)
      .set('Authorization', `Bearer ${cafeBToken}`)
      .send({ price: 1 });
    assert.equal(idorProduct.status, 404);

    const idorOrder = await request(app)
      .get(`/api/orders/${posOrderId}`)
      .set('Authorization', `Bearer ${cafeBToken}`);
    assert.equal(idorOrder.status, 404);

    // Verify DB integrity
    const integrity = db.pragma('integrity_check', { simple: true });
    assert.equal(integrity, 'ok');

    console.log('✅ brewdesk-cross-role-e2e.test.ts: ALL 4 ROLES + ISOLATION PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
