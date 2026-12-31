import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const REPO_ROOT = 'C:\\Users\\Hp\\Downloads\\FloCafe-main';
const bcrypt = require(path.join(REPO_ROOT, 'node_modules/bcryptjs'));
const express = require(path.join(REPO_ROOT, 'node_modules/express'));
const request = require(path.join(REPO_ROOT, 'node_modules/supertest'));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-audit-p3-'));
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'electron') {
    return { app: { isPackaged: true, getPath: () => tmpDir, getVersion: () => 'audit-test' } };
  }
  return origLoad.apply(this, arguments as unknown as [string, unknown, boolean]);
};

async function run() {
  process.env.FLO_USER_DATA_DIR = tmpDir;
  process.env.NODE_ENV = 'test';
  const { getDbPath, initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require(path.join(REPO_ROOT, 'main/db'));
  const { requireAuth } = require(path.join(REPO_ROOT, 'main/server'));
  const { registerRoutes } = require(path.join(REPO_ROOT, 'main/routes'));
  const { createCafe } = require(path.join(REPO_ROOT, 'main/services/super-admin'));

  console.log('RESOLVED_DB_PATH:', getDbPath());
  initDatabase();
  upsertSettings({
    country: 'IN',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    setup_completed: 'true',
    offline_mode: 'true',
    cloud_sync_enabled: '0',
    cloud_reports_enabled: '0',
    cloud_command_polling_enabled: '0',
    cloud_services_disabled_by_user: 'true',
    whatsapp_enabled: 'false',
    telemetry_enabled: 'false',
    taxes_enabled: 'false',
  });

  const db = getDatabase();
  const ts = now();
  const saId = 'audit-sa-p3';
  db.prepare('INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, NULL, ?)').run(
    saId, 'sa@p3.local', await bcrypt.hash('SuperAudit123!', 4), 'Audit SA', 'owner', ts,
  );

  // 1. Onboarding: Super Admin creates Cafe -> Owner logs in -> Profile/Branding -> Table & QR
  const cafe = await createCafe(
    { name: 'Daily Grind Audit', slug: 'daily-grind-p3', owner_name: 'Owner P3', owner_email: 'owner@p3.local', owner_password: 'OwnerPass123!', status: 'active' },
    saId,
  );
  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  registerRoutes(app);

  const loginRes = await request(app).post('/api/auth/login').send({ email: 'owner@p3.local', password: 'OwnerPass123!', cafe_slug: cafe.cafe.slug });
  assert.equal(loginRes.status, 200);
  const tok = loginRes.body.access_token as string;

  const profPut = await request(app).put('/api/cafe/profile').set('Authorization', 'Bearer ' + tok).send({
    name: 'Daily Grind Updated',
    branding: { primary_color: '#1E3A8A', secondary_color: '#172554', accent_color: '#3B82F6' },
  });
  const tbl = await request(app).post('/api/tables').set('Authorization', 'Bearer ' + tok).send({ number: 'T-01', capacity: 4 });
  const qr = await request(app).post('/api/table-qr').set('Authorization', 'Bearer ' + tok).send({ table_id: tbl.body.table.id, kind: 'table' });

  // 2. Menu + Inventory + Recipe
  const cat = await request(app).post('/api/categories').set('Authorization', 'Bearer ' + tok).send({ name: 'Coffee' });
  const prod = await request(app).post('/api/products').set('Authorization', 'Bearer ' + tok).send({
    name: 'Pour Over',
    price: 200,
    category_id: cat.body.category.id,
    track_inventory: true,
    stock_quantity: 10,
    low_stock_threshold: 3,
  });
  const prodId = prod.body.product.id;
  const sup = await request(app).post('/api/supplies').set('Authorization', 'Bearer ' + tok).send({
    name: 'Arabica Beans',
    base_unit: 'kg',
    current_stock: 5,
    low_stock_threshold: 1,
  });
  const recipe = await request(app).post('/api/recipes').set('Authorization', 'Bearer ' + tok).send({
    product_id: prodId,
    ingredients: [{ supply_id: sup.body.supply.id, quantity: 0.25, unit: 'kg' }],
  });

  // 3. POS Order -> Stock Deduction -> Bill Generation
  const ord = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tok).send({
    type: 'dine_in',
    table_id: tbl.body.table.id,
    items: [{ product_id: prodId, quantity: 2 }],
  });
  const prodAfterOrd = await request(app).get('/api/products/' + prodId).set('Authorization', 'Bearer ' + tok);
  const bill = await request(app).post('/api/bills/generate').set('Authorization', 'Bearer ' + tok).send({ order_id: ord.body.order.id });
  const billId = bill.body.bill.id;

  // 4. Discount & Payment Tampering Closure + Valid Payment + Refund
  const negDisc = await request(app).post(`/api/bills/${billId}/applyDiscount`).set('Authorization', 'Bearer ' + tok).send({ discount_type: 'fixed', discount_value: -50, discount_reason: 'Bad' });
  const overDisc = await request(app).post(`/api/bills/${billId}/applyDiscount`).set('Authorization', 'Bearer ' + tok).send({ discount_type: 'percentage', discount_value: 150, discount_reason: 'Bad' });
  const validDisc = await request(app).post(`/api/bills/${billId}/applyDiscount`).set('Authorization', 'Bearer ' + tok).send({ discount_type: 'fixed', discount_value: 50, discount_reason: 'Loyalty' });
  const negPay = await request(app).post(`/api/bills/${billId}/payment`).set('Authorization', 'Bearer ' + tok).send({ payment_method: 'cash', amount: -10 });
  const billTotalAfterDisc = validDisc.body?.bill?.total ?? 350;
  const validPay = await request(app).post(`/api/bills/${billId}/payment`).set('Authorization', 'Bearer ' + tok).send({ payment_method: 'cash', amount: billTotalAfterDisc });
  const refundRes = await request(app).post('/api/refunds').set('Authorization', 'Bearer ' + tok).send({ bill_id: billId, amount: 50, reason: 'Customer satisfaction', method: 'cash' });

  // 5. Reports Accuracy vs Underlying Records
  const summary = await request(app).get('/api/reports/summary').set('Authorization', 'Bearer ' + tok);
  const topProd = await request(app).get('/api/reports/topProducts').set('Authorization', 'Bearer ' + tok);
  const subCurrent = await request(app).get('/api/subscriptions/current').set('Authorization', 'Bearer ' + tok);

  console.log('PHASE3_RESULTS:', JSON.stringify({
    onboarding: { profilePut: profPut.status, tableCreate: tbl.status, qrCreate: qr.status },
    catalogAndInventory: {
      cat: cat.status,
      prod: prod.status,
      sup: sup.status,
      recipe: recipe.status,
      stockBefore: 10,
      stockAfterOrder: prodAfterOrd.body?.product?.stock_quantity,
    },
    billingAndTamper: {
      orderStatus: ord.status,
      orderTotal: ord.body?.order?.total,
      billGenStatus: bill.status,
      negDisc: negDisc.status,
      overDisc: overDisc.status,
      validDisc: { status: validDisc.status, newTotal: billTotalAfterDisc },
      negPay: negPay.status,
      validPay: { status: validPay.status, paymentStatus: validPay.body?.bill?.payment_status },
      refund: refundRes.status,
    },
    reportsAndSubscription: {
      summaryStatus: summary.status,
      summaryOrders: summary.body?.summary?.orders,
      summaryBills: summary.body?.summary?.bills,
      topProducts: topProd.body?.topProducts?.map((p: any) => ({ name: p.product_name, qty: p.total_quantity })),
      subscription: { status: subCurrent.status, plan: subCurrent.body?.subscription?.plan_code || subCurrent.body?.subscription?.plan_id },
    },
  }));

  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
