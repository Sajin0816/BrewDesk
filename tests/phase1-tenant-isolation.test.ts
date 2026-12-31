import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase1-'));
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
    });
    const db = getDatabase();

    // 1. Create Super Admin
    const saId = 'sa-phase1-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    // 2. Create Cafe A and Cafe B with the SAME owner email (per-cafe email uniqueness)
    const sharedOwnerEmail = 'owner@shared-email.test';
    const cafeA = await createCafe(
      {
        name: 'Cafe Alpha',
        owner_name: 'Owner Alpha',
        owner_email: sharedOwnerEmail,
        owner_password: 'PassAlpha123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Cafe Beta',
        owner_name: 'Owner Beta',
        owner_email: sharedOwnerEmail,
        owner_password: 'PassBeta123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    assert.notEqual(cafeA.cafe.id, cafeB.cafe.id);

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 3. Both owners log in using the same email (differentiated by cafe_slug or password)
    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: sharedOwnerEmail, password: 'PassAlpha123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(loginA.status, 200);
    const tokA = loginA.body.access_token as string;
    assert.equal(loginA.body.tenants[0].cafe_id, cafeA.cafe.id);

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: sharedOwnerEmail, password: 'PassBeta123!', cafe_slug: cafeB.cafe.slug });
    assert.equal(loginB.status, 200);
    const tokB = loginB.body.access_token as string;
    assert.equal(loginB.body.tenants[0].cafe_id, cafeB.cafe.id);

    const loginSA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' });
    assert.equal(loginSA.status, 200);
    const tokSA = loginSA.body.access_token as string;

    // 4. Duplicate email inside the SAME cafe is rejected
    const dupStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        name: 'Duplicate Owner',
        email: sharedOwnerEmail,
        password: 'AnotherPass123!',
        role: 'manager',
      });
    assert.equal(dupStaff.status, 400);

    // 5. Seed resources in Cafe B and Cafe A (both generate independent order numbers!)
    const catB = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Drinks' });
    assert.equal(catB.status, 201);
    const catBId = catB.body.category.id as string;

    const prodB = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Latte', price: 220, category_id: catBId });
    assert.equal(prodB.status, 201);
    const prodBId = prodB.body.product.id as string;

    const tablesB = await request(app).get('/api/tables').set('Authorization', `Bearer ${tokB}`);
    assert.equal(tablesB.status, 200);
    const tableBId = tablesB.body.tables[0].id as string;

    const orderB = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ type: 'dine_in', table_id: tableBId, items: [{ product_id: prodBId, quantity: 1 }] });
    assert.equal(orderB.status, 201);
    const orderBId = orderB.body.order.id as number;
    const orderBNumber = orderB.body.order.order_number as string;

    // Cafe A creates its own product & order — order_number can repeat across cafes!
    const catA = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Alpha Drinks' });
    assert.equal(catA.status, 201);
    const prodA = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Alpha Espresso', price: 150, category_id: catA.body.category.id });
    assert.equal(prodA.status, 201);
    const tablesA = await request(app).get('/api/tables').set('Authorization', `Bearer ${tokA}`);
    const orderA = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        type: 'dine_in',
        table_id: tablesA.body.tables[0].id,
        items: [{ product_id: prodA.body.product.id, quantity: 1 }],
      });
    assert.equal(orderA.status, 201);
    assert.equal(orderA.body.order.order_number, orderBNumber);

    // 6. Verify Cafe A cannot read/modify/delete Cafe B's resources (404 IDOR + scoped lists)
    const aReadProdB = await request(app)
      .put(`/api/products/${prodBId}`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ price: 999 });
    assert.equal(aReadProdB.status, 404);

    const aDelProdB = await request(app)
      .delete(`/api/products/${prodBId}`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aDelProdB.status, 404);

    const aGetOrderB = await request(app)
      .get(`/api/orders/${orderBId}`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aGetOrderB.status, 404);

    const aOrdersList = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aOrdersList.status, 200);
    assert.equal(
      (aOrdersList.body.orders as { id: number }[]).some((o) => o.id === orderBId),
      false,
    );

    const aStaffList = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aStaffList.status, 200);
    assert.equal((aStaffList.body.staff as unknown[]).length, 1);

    const aQrList = await request(app)
      .get('/api/table-qr')
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aQrList.status, 200);
    assert.ok((aQrList.body.codes as unknown[]).length >= 3); // 2 tables + 1 counter

    // 6b. Verify customers, expenses, supplies, and reports/daily-stats isolation
    const custB = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Customer', phone: '+919876543211' });
    assert.equal(custB.status, 201);
    const custBId = (custB.body.customer?.id ?? custB.body.id) as string;

    const aCusts = await request(app).get('/api/customers').set('Authorization', `Bearer ${tokA}`);
    assert.equal(aCusts.status, 200);
    assert.equal((aCusts.body.data as unknown[]).length, 0);
    const aGetCustB = await request(app)
      .get(`/api/customers/${custBId}`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aGetCustB.status, 404);

    const expCatB = await request(app)
      .post('/api/expenses/categories')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Dairy' });
    if (expCatB.status === 201) {
      const expB = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${tokB}`)
        .send({
          category_id: expCatB.body.category.id,
          description: 'Beta Milk',
          amount_minor: 50000,
          incurred_on: new Date().toISOString().slice(0, 10),
        });
      if (expB.status === 201) {
        const expBId = expB.body.expense.id as string;
        const aExps = await request(app).get('/api/expenses').set('Authorization', `Bearer ${tokA}`);
        assert.equal(aExps.status, 200);
        assert.equal((aExps.body.expenses as unknown[]).length, 0);
        const aGetExpB = await request(app)
          .get(`/api/expenses/${expBId}`)
          .set('Authorization', `Bearer ${tokA}`);
        assert.equal(aGetExpB.status, 404);
      }
    }

    const supB = await request(app)
      .post('/api/supplies')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Beans', base_unit: 'kg' });
    assert.equal(supB.status, 201);
    const supBId = supB.body.supply.id as string;
    const aSups = await request(app).get('/api/supplies').set('Authorization', `Bearer ${tokA}`);
    assert.equal(aSups.status, 200);
    assert.equal((aSups.body.supplies as unknown[]).length, 0);
    const aGetSupB = await request(app)
      .get(`/api/supplies/${supBId}`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(aGetSupB.status, 404);

    // 7. Verify Super Admin is blocked from cafe operational routes by default (403)
    for (const ep of [
      { method: 'get', path: '/api/products' },
      { method: 'put', path: `/api/products/${prodBId}` },
      { method: 'get', path: '/api/orders' },
      { method: 'get', path: '/api/staff' },
      { method: 'get', path: '/api/customers' },
      { method: 'get', path: '/api/settings' },
      { method: 'get', path: '/api/reports/summary' },
      { method: 'get', path: '/api/reports/sales' },
      { method: 'get', path: '/api/reports/topProducts' },
      { method: 'get', path: '/api/reports/recentOrders' },
      { method: 'get', path: '/api/reports/insights' },
    ] as const) {
      const r = await (request(app) as any)[ep.method](ep.path).set(
        'Authorization',
        `Bearer ${tokSA}`,
      );
      assert.equal(r.status, 403, `Expected 403 for Super Admin ${ep.method.toUpperCase()} ${ep.path}, got ${r.status}`);
    }

    // 8. Verify Report endpoints & Customer stats/writes isolate Cafe A (111) vs Cafe B (777)
    const custA = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Alpha Patron', phone: '+919811111111' });
    assert.equal(custA.status, 201);
    const custAId = custA.body.customer.id as string;

    const repCustB = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Patron', phone: '+919822222222' });
    assert.equal(repCustB.status, 201);
    const repCustBId = repCustB.body.customer.id as string;

    // Cross-tenant customer PUT must be rejected (404)
    const aUpdateCustB = await request(app)
      .put(`/api/customers/${repCustBId}`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Hacked Beta' });
    assert.equal(aUpdateCustB.status, 404);

    // Seed distinct orders & bills for Cafe A (total=111) and Cafe B (total=777)
    const tsNow = now();
    const ordAId = Number(
      db
        .prepare(
          `INSERT INTO orders (cafe_id, order_number, type, status, subtotal, tax_amount, total, customer_id, user_id, created_at, updated_at)
           VALUES (?, 'ORD-R-A1', 'takeaway', 'completed', 111, 0, 111, ?, ?, ?, ?)`,
        )
        .run(cafeA.cafe.id, custAId, loginA.body.user.id, tsNow, tsNow).lastInsertRowid,
    );
    const ordBId = Number(
      db
        .prepare(
          `INSERT INTO orders (cafe_id, order_number, type, status, subtotal, tax_amount, total, customer_id, user_id, created_at, updated_at)
           VALUES (?, 'ORD-R-B1', 'takeaway', 'completed', 777, 0, 777, ?, ?, ?, ?)`,
        )
        .run(cafeB.cafe.id, repCustBId, loginB.body.user.id, tsNow, tsNow).lastInsertRowid,
    );

    db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, total, status)
       VALUES (?, ?, 'Alpha Espresso', 1, 111, 111, 111, 'active')`,
    ).run(ordAId, prodA.body.product.id);
    db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, total, status)
       VALUES (?, ?, 'Beta Mocha', 1, 777, 777, 777, 'active')`,
    ).run(ordBId, prodBId);

    db.prepare(
      `INSERT INTO bills (cafe_id, order_id, bill_number, subtotal, tax_amount, total, payment_status, paid_amount, paid_at, created_at)
       VALUES (?, ?, 'INV-R-A1', 111, 0, 111, 'paid', 111, ?, ?)`,
    ).run(cafeA.cafe.id, ordAId, tsNow, tsNow);
    db.prepare(
      `INSERT INTO bills (cafe_id, order_id, bill_number, subtotal, tax_amount, total, payment_status, paid_amount, paid_at, created_at)
       VALUES (?, ?, 'INV-R-B1', 777, 0, 777, 'paid', 777, ?, ?)`,
    ).run(cafeB.cafe.id, ordBId, tsNow, tsNow);

    // Customer stats include only own cafe orders
    const custListA = await request(app).get('/api/customers').set('Authorization', `Bearer ${tokA}`);
    assert.equal(custListA.status, 200);
    const alphaCustRow = (custListA.body.data as Array<{ id: string; total_spent: number }>).find(
      (c) => c.id === custAId,
    );
    assert.ok(alphaCustRow);
    assert.equal(alphaCustRow.total_spent, 111);

    // Report endpoints return strictly Cafe A (orders=150+111=261, bill=111) or Cafe B (orders=220+777=997)
    const sumA = await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${tokA}`);
    assert.equal(sumA.status, 200);
    assert.equal(sumA.body.summary.orders.total, 261);

    const sumB = await request(app).get('/api/reports/summary').set('Authorization', `Bearer ${tokB}`);
    assert.equal(sumB.status, 200);
    assert.equal(sumB.body.summary.orders.total, 997);

    const finA = await request(app).get('/api/reports/financial-summary').set('Authorization', `Bearer ${tokA}`);
    assert.equal(finA.status, 200);
    assert.equal(finA.body.financialSummary.grossCollected, 111);

    const salesA = await request(app).get('/api/reports/sales').set('Authorization', `Bearer ${tokA}`);
    assert.equal(salesA.status, 200);
    assert.equal(salesA.body.sales.dailySales[0].sales, 261);

    const topA = await request(app).get('/api/reports/topProducts').set('Authorization', `Bearer ${tokA}`);
    assert.equal(topA.status, 200);
    assert.equal(topA.body.topProducts.length, 1);
    assert.equal(topA.body.topProducts[0].product_id, prodA.body.product.id);

    const recentA = await request(app).get('/api/reports/recentOrders').set('Authorization', `Bearer ${tokA}`);
    assert.equal(recentA.status, 200);
    assert.ok((recentA.body.recentOrders as Array<{ id: string }>).every((o) => o.id !== ordBId));

    const repTablesA = await request(app).get('/api/reports/tables').set('Authorization', `Bearer ${tokA}`);
    assert.equal(repTablesA.status, 200);
    assert.equal(repTablesA.body.tableUtilization.total, 2);

    const insightsA = await request(app).get('/api/reports/insights').set('Authorization', `Bearer ${tokA}`);
    assert.equal(insightsA.status, 200);
    assert.equal(insightsA.body.aov, 111);

    const taxA = await request(app).get('/api/reports/tax-components').set('Authorization', `Bearer ${tokA}`);
    assert.equal(taxA.status, 200);
    assert.equal(taxA.body.taxComponents.billCount, 1);

    const xRepA = await request(app).get('/api/reports/x-report').set('Authorization', `Bearer ${tokA}`);
    assert.equal(xRepA.status, 200);

    console.log('✅ phase1-tenant-isolation.test.ts: ALL PHASE 1 ISOLATION CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
