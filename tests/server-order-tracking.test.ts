import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-server-tracking-'));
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
  const { initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require('../main/db');
  const { requireAuth } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { createCafe } = require('../main/services/super-admin');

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

    const saId = 'sa-tracking-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@tracking.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Tracking Cafe A',
        slug: 'tracking-cafe-a',
        owner_name: 'Owner A',
        owner_email: 'owner-a@tracking.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Tracking Cafe B',
        slug: 'tracking-cafe-b',
        owner_name: 'Owner B',
        owner_email: 'owner-b@tracking.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );

    const serverAId = 'server-a-track';
    const chefAId = 'chef-a-track';
    const serverBId = 'server-b-track';
    const passHash = await bcrypt.hash('StaffPass123!', 4);
    for (const [id, email, name, role, cafeId] of [
      [serverAId, 'server-a@tracking.test', 'Server A', 'server', cafeA.cafe.id],
      [chefAId, 'chef-a@tracking.test', 'Chef A', 'chef', cafeA.cafe.id],
      [serverBId, 'server-b@tracking.test', 'Server B', 'server', cafeB.cafe.id],
    ] as const) {
      db.prepare(
        `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
      ).run(id, email, passHash, name, role, cafeId, now());
    }

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    const loginAs = async (email: string, password: string, slug: string) => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email, password, cafe_slug: slug });
      assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
      return res.body.access_token as string;
    };

    const serverAToken = await loginAs('server-a@tracking.test', 'StaffPass123!', 'tracking-cafe-a');
    const chefAToken = await loginAs('chef-a@tracking.test', 'StaffPass123!', 'tracking-cafe-a');
    const serverBToken = await loginAs('server-b@tracking.test', 'StaffPass123!', 'tracking-cafe-b');

    // Create category & 2 products in Cafe A
    const catId = 'cat-track-a';
    const prod1Id = 'prod-track-1';
    const prod2Id = 'prod-track-2';
    db.prepare(
      `INSERT INTO categories (id, cafe_id, name, is_active, created_at) VALUES (?, ?, 'Mains', 1, ?)`,
    ).run(catId, cafeA.cafe.id, now());
    db.prepare(
      `INSERT INTO products (id, cafe_id, category_id, name, price, is_active, requires_kitchen, created_at)
       VALUES (?, ?, ?, 'Butter Chicken', 320, 1, 1, ?), (?, ?, ?, 'Jeera Rice', 160, 1, 1, ?)`,
    ).run(prod1Id, cafeA.cafe.id, catId, now(), prod2Id, cafeA.cafe.id, catId, now());

    const tableA = db
      .prepare('SELECT id FROM tables WHERE cafe_id = ? LIMIT 1')
      .get(cafeA.cafe.id) as { id: string };

    // 1. Server A creates order
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${serverAToken}`)
      .send({
        table_id: tableA.id,
        type: 'dine_in',
        items: [
          { product_id: prod1Id, quantity: 1 },
          { product_id: prod2Id, quantity: 1 },
        ],
      });
    assert.equal(createRes.status, 201);
    const orderId = createRes.body.order.id;
    const item1 = createRes.body.order.items[0];
    const item2 = createRes.body.order.items[1];

    // 2. Server A cannot update kitchen preparation status
    const forbiddenPrep = await request(app)
      .patch(`/api/order-items/${item1.id}/status`)
      .set('Authorization', `Bearer ${serverAToken}`)
      .send({ status: 'preparing' });
    assert.equal(forbiddenPrep.status, 403);

    // 3. Server A cannot mark pending item as served
    const earlyServe = await request(app)
      .post(`/api/order-items/${item1.id}/serve`)
      .set('Authorization', `Bearer ${serverAToken}`);
    assert.equal(earlyServe.status, 409);

    // 4. Chef A marks item 1 preparing -> ready
    const prepRes = await request(app)
      .patch(`/api/order-items/${item1.id}/status`)
      .set('Authorization', `Bearer ${chefAToken}`)
      .send({ status: 'preparing' });
    assert.equal(prepRes.status, 200);

    const readyRes = await request(app)
      .patch(`/api/order-items/${item1.id}/status`)
      .set('Authorization', `Bearer ${chefAToken}`)
      .send({ status: 'ready' });
    assert.equal(readyRes.status, 200);

    // 5. Cross-tenant: Server B cannot serve Cafe A's ready item
    const crossTenantServe = await request(app)
      .post(`/api/order-items/${item1.id}/serve`)
      .set('Authorization', `Bearer ${serverBToken}`);
    assert.equal(crossTenantServe.status, 404);

    // 6. Server A marks item 1 served; item 2 remains pending and order stays active
    const serve1Res = await request(app)
      .post(`/api/order-items/${item1.id}/serve`)
      .set('Authorization', `Bearer ${serverAToken}`);
    assert.equal(serve1Res.status, 200);
    assert.equal(serve1Res.body.order.items[0].status, 'served');
    assert.equal(serve1Res.body.order.items[1].status, 'pending');
    assert.notEqual(serve1Res.body.order.status, 'served');

    // 7. Chef A marks item 2 ready, Server A marks item 2 served -> full order becomes served
    const ready2Res = await request(app)
      .patch(`/api/order-items/${item2.id}/status`)
      .set('Authorization', `Bearer ${chefAToken}`)
      .send({ status: 'ready' });
    assert.equal(ready2Res.status, 200);

    const serve2Res = await request(app)
      .post(`/api/order-items/${item2.id}/serve`)
      .set('Authorization', `Bearer ${serverAToken}`);
    assert.equal(serve2Res.status, 200);
    assert.equal(serve2Res.body.order.status, 'served');
    assert.ok(serve2Res.body.order.served_at, 'Order served_at timestamp recorded');

    const finalOrder = db.prepare('SELECT status, served_at FROM orders WHERE id = ?').get(orderId) as {
      status: string;
      served_at: string | null;
    };
    assert.equal(finalOrder.status, 'served');
    assert.ok(finalOrder.served_at);

    console.log('✅ server-order-tracking.test.ts: ALL CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ server-order-tracking.test.ts FAILED:', err);
  process.exit(1);
});
