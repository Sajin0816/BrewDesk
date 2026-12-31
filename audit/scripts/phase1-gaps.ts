import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const REPO_ROOT = 'C:\\Users\\Hp\\Downloads\\FloCafe-main';
const bcrypt = require(path.join(REPO_ROOT, 'node_modules/bcryptjs'));
const express = require(path.join(REPO_ROOT, 'node_modules/express'));
const request = require(path.join(REPO_ROOT, 'node_modules/supertest'));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-audit-p1gaps-'));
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
  });

  const db = getDatabase();
  const ts = now();
  const saId = 'audit-sa-gaps';
  db.prepare('INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, NULL, ?)').run(
    saId, 'sa@audit.local', await bcrypt.hash('SuperAudit123!', 4), 'Audit SA', 'owner', ts,
  );

  const cafeA = await createCafe({ name: 'Gap Cafe A', slug: 'gap-a', owner_name: 'Owner A', owner_email: 'owner-a@gap.local', owner_password: 'OwnerAPass123!', status: 'active' }, saId);
  const cafeB = await createCafe({ name: 'Gap Cafe B', slug: 'gap-b', owner_name: 'Owner B', owner_email: 'owner-b@gap.local', owner_password: 'OwnerBPass123!', status: 'active' }, saId);

  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  registerRoutes(app);

  const login = async (email: string, password: string, cafe_slug: string) => {
    const r = await request(app).post('/api/auth/login').send({ email, password, cafe_slug });
    assert.equal(r.status, 200);
    return r.body.access_token as string;
  };
  const tokA = await login('owner-a@gap.local', 'OwnerAPass123!', 'gap-a');
  const tokB = await login('owner-b@gap.local', 'OwnerBPass123!', 'gap-b');

  // Seed distinct identifiable records in both Cafe A and Cafe B
  const catB = await request(app).post('/api/categories').set('Authorization', 'Bearer ' + tokB).send({ name: 'CAFE_B_CAT_UNIQUE' });
  const catBId = catB.body.category.id;
  const prodB = await request(app).post('/api/products').set('Authorization', 'Bearer ' + tokB).send({
    name: 'CAFE_B_SECRET_LATTE',
    price: 777,
    category_id: catBId,
    track_inventory: true,
    stock_quantity: 10,
  });
  const prodBId = prodB.body.product.id;
  const agB = await request(app).post('/api/addon-groups').set('Authorization', 'Bearer ' + tokB).send({
    name: 'CAFE_B_ADDON_GRP',
    addons: [{ name: 'CAFE_B_ADDON_ITEM', price: 55 }],
  });
  const agBId = agB.body.addon_group.id;
  const addonBId = agB.body.addon_group.addons?.[0]?.id;
  const supB = await request(app).post('/api/supplies').set('Authorization', 'Bearer ' + tokB).send({
    name: 'CAFE_B_SUPPLY_BEANS',
    base_unit: 'kg',
    current_stock: 25,
    low_stock_threshold: 5,
  });
  const supBId = supB.body.supply.id;
  const ksB = await request(app).post('/api/kitchen-stations').set('Authorization', 'Bearer ' + tokB).send({ name: 'CAFE_B_STATION' });
  const ksBId = ksB.body.kitchenStation.id;
  await request(app).post('/api/printers').set('Authorization', 'Bearer ' + tokB).send({ name: 'CAFE_B_PRINTER', connection_type: 'network', ip_address: '10.0.0.55', port: 9100 });
  await request(app).post('/api/tables').set('Authorization', 'Bearer ' + tokB).send({ number: 'CAFE_B_T99', capacity: 4 });
  await request(app).post('/api/customers').set('Authorization', 'Bearer ' + tokB).send({ name: 'CAFE_B_CUST', phone: '+919811112222' });
  await request(app).post('/api/coupons').set('Authorization', 'Bearer ' + tokB).send({ code: 'CAFEB50', name: 'Cafe B Promo', type: 'fixed', value: 50 });
  db.prepare('INSERT INTO expense_categories (id, name, name_key, created_by, updated_by, cafe_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'expcat-b-gap', 'CAFE_B_EXPCAT', 'cafe_b_expcat', cafeB.owner_user_id || saId, cafeB.owner_user_id || saId, cafeB.cafe.id, ts, ts,
  );
  await request(app).post('/api/expenses').set('Authorization', 'Bearer ' + tokB).set('Idempotency-Key', 'gap-exp-b').send({
    category_id: 'expcat-b-gap',
    amount_minor: 9900,
    description: 'CAFE_B_EXPENSE',
    incurred_on: '2026-12-31',
  });
  const ordB = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokB).send({
    type: 'takeaway',
    items: [{ product_id: prodBId, quantity: 1 }],
  });
  await request(app).post('/api/bills/generate').set('Authorization', 'Bearer ' + tokB).send({ order_id: ordB.body.order.id });

  // Seed Cafe A baseline product & order
  const prodA = await request(app).post('/api/products').set('Authorization', 'Bearer ' + tokA).send({ name: 'CAFE_A_ESPRESSO', price: 120 });
  const prodAId = prodA.body.product.id;

  // 1. Check list, search, report, export endpoints as Cafe A for any Cafe B markers
  const markers = ['CAFE_B_CAT_UNIQUE', 'CAFE_B_SECRET_LATTE', 'CAFE_B_ADDON_GRP', 'CAFE_B_SUPPLY_BEANS', 'CAFE_B_STATION', 'CAFE_B_PRINTER', 'CAFE_B_T99', 'CAFE_B_CUST', 'CAFEB50', 'CAFE_B_EXPENSE'];
  const scanEndpoints = [
    '/api/categories',
    '/api/products',
    '/api/products?search=CAFE_B',
    '/api/addon-groups',
    '/api/tables',
    '/api/table-qr',
    '/api/orders',
    '/api/bills',
    '/api/customers',
    '/api/customers?search=CAFE_B',
    '/api/expenses',
    '/api/supplies',
    '/api/coupons',
    '/api/recipes',
    '/api/kitchen-stations',
    '/api/printers',
    '/api/staff',
    '/api/audit',
    '/api/reports/summary',
    '/api/reports/sales',
    '/api/reports/topProducts',
    '/api/reports/recentOrders',
    '/api/reports/tables',
    '/api/reports/insights',
    '/api/reports/x-report',
    '/api/reports/z-report',
    '/api/reports/daily-invoices/export?date=2026-12-31',
  ];
  const scanResults: any[] = [];
  for (const ep of scanEndpoints) {
    const r = await request(app).get(ep).set('Authorization', 'Bearer ' + tokA);
    const raw = typeof r.text === 'string' && r.text ? r.text : JSON.stringify(r.body ?? '');
    const leaked = markers.filter((m) => raw.includes(m));
    scanResults.push({ ep, status: r.status, leaked });
  }
  console.log('LIST_SEARCH_REPORT_EXPORT_SCAN:', JSON.stringify(scanResults));

  // 2. BD-006 deep impact: Cafe A creates order using Cafe B's product_id
  const stockBefore = (db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(prodBId) as { stock_quantity: number }).stock_quantity;
  const bd006Ord = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    items: [{ product_id: prodBId, quantity: 2 }],
  });
  const stockAfter = (db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(prodBId) as { stock_quantity: number }).stock_quantity;
  const repBAfter = await request(app).get('/api/reports/summary').set('Authorization', 'Bearer ' + tokB);
  const topBAfter = await request(app).get('/api/reports/topProducts').set('Authorization', 'Bearer ' + tokB);
  console.log('BD006_IMPACT:', JSON.stringify({
    status: bd006Ord.status,
    exposesName: JSON.stringify(bd006Ord.body).includes('CAFE_B_SECRET_LATTE'),
    exposesPrice777: JSON.stringify(bd006Ord.body).includes('777'),
    stockBefore,
    stockAfter,
    bOrderCount: repBAfter.body?.summary?.orders?.count,
    bTopProducts: topBAfter.body?.topProducts?.map((p: any) => ({ name: p.product_name, qty: p.total_quantity })),
  }));

  // 3. Other body IDs tampering: addons, recipe ingredients, product category/addon_group, station
  const bodyAddon = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    items: [{ product_id: prodAId, quantity: 1, addons: addonBId ? [{ id: addonBId, quantity: 1 }] : [] }],
  });
  const bodyRecipeProdB = await request(app).post('/api/recipes').set('Authorization', 'Bearer ' + tokA).send({
    product_id: prodBId,
    supply_id: supBId,
    quantity: 1,
  });
  const bodyRecipeSupB = await request(app).post('/api/recipes').set('Authorization', 'Bearer ' + tokA).send({
    product_id: prodAId,
    supply_id: supBId,
    quantity: 1,
  });
  const bodyProdWithBCat = await request(app).post('/api/products').set('Authorization', 'Bearer ' + tokA).send({
    name: 'A Item With B Cat',
    price: 100,
    category_id: catBId,
    addon_group_ids: [agBId],
  });
  const bodyOrderItemStation = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    items: [{ product_id: prodAId, quantity: 1, kitchen_station_id: ksBId }],
  });

  console.log('OTHER_BODY_IDS:', JSON.stringify({
    orderWithBAddon: { status: bodyAddon.status, exposesBAddon: JSON.stringify(bodyAddon.body).includes('CAFE_B_ADDON_ITEM') },
    recipeWithBProdAndSup: bodyRecipeProdB.status,
    recipeWithAProdAndBSup: bodyRecipeSupB.status,
    prodWithBCatAndAddonGrp: bodyProdWithBCat.status,
    orderWithBStation: bodyOrderItemStation.status,
  }));

  // Assertions enforcing secure multi-tenant behavior (BD-006..BD-011)
  for (const row of scanResults) {
    assert.deepEqual(row.leaked, [], `Cross-tenant leak on ${row.ep}: ${row.leaked.join(',')}`);
  }
  assert.ok([400, 404].includes(bd006Ord.status), `BD-006: expected 400/404 for cross-tenant product_id, got ${bd006Ord.status}`);
  assert.equal(stockAfter, stockBefore, `BD-006: Cafe B stock changed (${stockBefore} -> ${stockAfter})`);
  assert.ok([400, 404].includes(bodyProdWithBCat.status), `BD-010: expected 400/404 for cross-tenant category/addon_group, got ${bodyProdWithBCat.status}`);
  assert.ok([400, 404].includes(bodyOrderItemStation.status), `BD-011: expected 400/404 for cross-tenant kitchen_station_id, got ${bodyOrderItemStation.status}`);

  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
