import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const REPO_ROOT = 'C:\\Users\\Hp\\Downloads\\FloCafe-main';
const bcrypt = require(path.join(REPO_ROOT, 'node_modules/bcryptjs'));
const express = require(path.join(REPO_ROOT, 'node_modules/express'));
const request = require(path.join(REPO_ROOT, 'node_modules/supertest'));
const jwt = require(path.join(REPO_ROOT, 'node_modules/jsonwebtoken'));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-audit-p2-'));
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
  const saId = 'audit-sa-p2';
  db.prepare('INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, NULL, ?)').run(
    saId, 'sa@p2.local', await bcrypt.hash('SuperAudit123!', 4), 'Audit SA', 'owner', ts,
  );

  const cafeA = await createCafe({ name: 'P2 Cafe A', slug: 'p2-a', owner_name: 'Owner A', owner_email: 'owner-a@p2.local', owner_password: 'OwnerAPass123!', status: 'active' }, saId);
  const cafeSusp = await createCafe({ name: 'P2 Suspended', slug: 'p2-susp', owner_name: 'Owner S', owner_email: 'owner-s@p2.local', owner_password: 'OwnerSPass123!', status: 'suspended' }, saId);

  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  registerRoutes(app);

  const loginRes = await request(app).post('/api/auth/login').send({ email: 'owner-a@p2.local', password: 'OwnerAPass123!', cafe_slug: 'p2-a' });
  assert.equal(loginRes.status, 200);
  const tokA = loginRes.body.access_token as string;

  // Seed product & QR table in Cafe A
  const prod = await request(app).post('/api/products').set('Authorization', 'Bearer ' + tokA).send({ name: 'Cappuccino', price: 180 });
  const prodId = prod.body.product.id;

  // ── A. BUSINESS LOGIC TAMPERING ──────────────────────────────────────────
  // 1. Price/total tampering on POST /api/orders
  const priceTamper = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    subtotal: 1,
    total: 1,
    tax_amount: 0,
    items: [{ product_id: prodId, quantity: 2, unit_price: 1, price: 1 }],
  });
  const negQty = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    items: [{ product_id: prodId, quantity: -2 }],
  });

  // 2. Discount tampering on bill
  const ordClean = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + tokA).send({
    type: 'takeaway',
    items: [{ product_id: prodId, quantity: 1 }],
  });
  const billClean = await request(app).post('/api/bills/generate').set('Authorization', 'Bearer ' + tokA).send({ order_id: ordClean.body.order.id });
  const billId = billClean.body.bill.id;
  const negDiscount = await request(app).put(`/api/bills/${billId}/discount`).set('Authorization', 'Bearer ' + tokA).send({ discount_type: 'fixed', discount_value: -50 });
  const overDiscount = await request(app).put(`/api/bills/${billId}/discount`).set('Authorization', 'Bearer ' + tokA).send({ discount_type: 'percentage', discount_value: 150 });

  // 3. Payment status tampering via PUT /api/bills/:id
  const payTamper = await request(app).put(`/api/bills/${billId}`).set('Authorization', 'Bearer ' + tokA).send({ payment_status: 'paid', paid_amount: 99999, total: 1 });
  const billCheck = await request(app).get(`/api/bills/${billId}`).set('Authorization', 'Bearer ' + tokA);

  // 4. Refund tampering (refund unpaid bill or negative/excessive refund)
  const badRefund = await request(app).post('/api/refunds').set('Authorization', 'Bearer ' + tokA).send({ bill_id: billId, amount: 500, reason: 'Tamper' });

  // 5. Subscription tampering (bad webhook HMAC + plan limit bypass)
  const badWebhook = await request(app).post('/api/subscriptions/webhook').set('x-billing-signature', 'bad-sig').send({ event_id: 'evt-1', type: 'invoice.paid' });
  const saLogin = await request(app).post('/api/auth/super-admin/login').send({ email: 'sa@p2.local', password: 'SuperAudit123!' });
  const tokSA = saLogin.body.access_token as string;
  const changePlanAsOwner = await request(app).post('/api/super-admin/cafes/' + cafeA.cafe.id + '/subscription').set('Authorization', 'Bearer ' + tokA).send({ plan_code: 'enterprise' });

  console.log('BIZ_LOGIC_RESULTS:', JSON.stringify({
    priceTamper: { status: priceTamper.status, actualTotal: priceTamper.body?.order?.total },
    negQty: negQty.status,
    negDiscount: negDiscount.status,
    overDiscount: overDiscount.status,
    payTamper: { putStatus: payTamper.status, billPayStatus: billCheck.body?.bill?.payment_status, billTotal: billCheck.body?.bill?.total },
    badRefund: badRefund.status,
    badWebhook: badWebhook.status,
    changePlanAsOwner: changePlanAsOwner.status,
    saTokPresent: Boolean(tokSA),
  }));

  // ── B. AUTHENTICATION & INPUT SECURITY (capped at <=20 attempts) ─────────
  const badEmail = await request(app).post('/api/auth/login').send({ email: 'nobody@p2.local', password: 'WrongPassword1!', cafe_slug: 'p2-a' });
  const badPass = await request(app).post('/api/auth/login').send({ email: 'owner-a@p2.local', password: 'WrongPassword1!', cafe_slug: 'p2-a' });
  const suspLogin = await request(app).post('/api/auth/login').send({ email: 'owner-s@p2.local', password: 'OwnerSPass123!', cafe_slug: cafeSusp.cafe.slug });
  const sqliLogin = await request(app).post('/api/auth/login').send({ email: "' OR 1=1 --", password: "' OR 1=1 --", cafe_slug: 'p2-a' });

  // JWT tampering: alg=none and wrong secret
  const algNoneTok = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' +
    Buffer.from(JSON.stringify({ userId: 'fake', role: 'owner', cafeId: cafeA.cafe.id })).toString('base64url') + '.';
  const badSigTok = jwt.sign({ userId: 'fake', role: 'owner', cafeId: cafeA.cafe.id }, 'wrong-secret');
  const algNoneRes = await request(app).get('/api/orders').set('Authorization', 'Bearer ' + algNoneTok);
  const badSigRes = await request(app).get('/api/orders').set('Authorization', 'Bearer ' + badSigTok);

  // Rate limit check (capped at 12 attempts <= 20)
  const rlStatuses: number[] = [];
  for (let i = 0; i < 12; i++) {
    const r = await request(app).post('/api/auth/login').send({ email: 'owner-a@p2.local', password: 'Wrong' + i, cafe_slug: 'p2-a' });
    rlStatuses.push(r.status);
  }

  // SQLi on search endpoint
  const sqliSearch = await request(app).get("/api/products?search=' OR 1=1 --").set('Authorization', 'Bearer ' + tokA);

  console.log('AUTH_SECURITY_RESULTS:', JSON.stringify({
    enumCheck: { badEmailStatus: badEmail.status, badEmailErr: badEmail.body?.error, badPassStatus: badPass.status, badPassErr: badPass.body?.error },
    suspLogin: suspLogin.status,
    sqliLogin: sqliLogin.status,
    algNoneRes: algNoneRes.status,
    badSigRes: badSigRes.status,
    rlStatuses,
    sqliSearch: { status: sqliSearch.status, count: sqliSearch.body?.products?.length },
  }));

  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
