import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-step4-'));
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => tmpDir, getVersion: () => 'test' } };
  }
  if (request === 'next/navigation') {
    return { usePathname: () => '/', useRouter: () => ({}), useSearchParams: () => new URLSearchParams() };
  }
  if (request === 'use-intl') return { useTranslations: () => () => '' };
  if (request === '@/store/auth') return { useAuthStore: () => ({}) };
  if (request === '@/lib/api') return {};
  if (request === '@/lib/printer/warnings-toast') return { showPrintLanguageLoadErrorsToast: () => {} };
  if (request.startsWith('@/')) {
    const rel = request.slice(2);
    return originalLoad.call(this, path.join(__dirname, '..', 'frontend', 'src', rel), parent, isMain);
  }
  return originalLoad.apply(this, arguments as unknown as [string, unknown, boolean]);
};

async function main(): Promise<void> {
  process.env.FLO_USER_DATA_DIR = tmpDir;
  process.env.PLATFORM_BASE_DOMAIN = 'brewdesk.example.com';

  const express = require('express');
  const request = require('supertest');
  const { initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require('../main/db');
  const { requireAuth } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { createCafe } = require('../main/services/super-admin');
  const { getLandingPage } = require('../frontend/src/components/layout/AuthGuard');

  try {
    // 1. Role-based landing routes
    const tenantWith = (perms: string[]) =>
      ({ id: 1, business_name: 'Cafe', permission_ids: perms }) as any;
    assert.equal(getLandingPage(tenantWith(['dashboard.view', 'pos.use'])), '/dashboard');
    assert.equal(getLandingPage(tenantWith(['pos.use', 'orders.read'])), '/pos');
    assert.equal(getLandingPage(tenantWith(['server-app.use', 'orders.read'])), '/server-standalone');
    assert.equal(getLandingPage(tenantWith(['kitchen.use'])), '/kds');

    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    const saId = 'sa-step4-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Login Cafe A',
        slug: 'login-cafe-a',
        owner_name: 'Owner A',
        owner_email: 'owner@logincafe.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Login Cafe B',
        slug: 'login-cafe-b',
        owner_name: 'Owner B',
        owner_email: 'owner-b@logincafe.test',
        owner_password: 'OwnerBPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );

    const ts = now();
    const serverId = 'srv-step4-a';
    const chefId = 'chf-step4-a';
    const cashierId = 'csh-step4-a';
    const passHash = await bcrypt.hash('StaffPass123!', 4);
    const pinHash = await bcrypt.hash('1357', 4);
    for (const [id, email, name, role] of [
      [serverId, 'server@logincafe.test', 'Server One', 'server'],
      [chefId, 'chef@logincafe.test', 'Chef One', 'chef'],
      [cashierId, 'cashier@logincafe.test', 'Cashier One', 'cashier'],
    ] as const) {
      db.prepare(
        `INSERT INTO users (id, cafe_id, email, password, pin_hash, name, role, is_active, is_super_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`,
      ).run(id, cafeA.cafe.id, email, passHash, pinHash, name, role, ts);
    }

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 2. Owner & Staff login within Cafe A
    const ownerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@logincafe.test', password: 'OwnerPass123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.body.user.role, 'owner');
    const tokOwner = ownerLogin.body.access_token as string;
    assert.equal(getLandingPage(ownerLogin.body.tenants[0]), '/dashboard');

    const serverLogin = await request(app)
      .post('/api/auth/pin-login')
      .send({ user_id: serverId, pin: '1357', cafe_slug: cafeA.cafe.slug });
    assert.equal(serverLogin.status, 200);
    assert.equal(serverLogin.body.user.role, 'server');
    const tokServer = serverLogin.body.access_token as string;
    assert.equal(getLandingPage(serverLogin.body.tenants[0]), '/server-standalone');

    const chefLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'chef@logincafe.test', password: 'StaffPass123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(chefLogin.status, 200);
    assert.equal(getLandingPage(chefLogin.body.tenants[0]), '/kds');

    const cashierLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'cashier@logincafe.test', password: 'StaffPass123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(cashierLogin.status, 200);
    assert.equal(getLandingPage(cashierLogin.body.tenants[0]), '/pos');

    // 3. Unauthorized access: Server cannot access owner-only routes (403)
    const ownerSummaryOk = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${tokOwner}`);
    assert.equal(ownerSummaryOk.status, 200);

    for (const p of ['/api/reports/summary', '/api/expenses', '/api/audit']) {
      const denied = await request(app).get(p).set('Authorization', `Bearer ${tokServer}`);
      assert.equal(denied.status, 403, `Expected 403 for server on GET ${p}`);
    }
    const deniedProfilePut = await request(app)
      .put('/api/cafe/profile')
      .set('Authorization', `Bearer ${tokServer}`)
      .send({ name: 'Hijacked' });
    assert.equal(deniedProfilePut.status, 403, 'Expected 403 for server on PUT /api/cafe/profile');

    // 4. Cross-tenant login rejection
    const crossEmailLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@logincafe.test', password: 'OwnerPass123!', cafe_slug: cafeB.cafe.slug });
    assert.equal(crossEmailLogin.status, 401);

    const crossPinLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Host', `${cafeB.cafe.slug}.brewdesk.example.com`)
      .send({ user_id: serverId, pin: '1357' });
    assert.equal(crossPinLogin.status, 403);

    // 5. Super Admin separation
    const saLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' });
    assert.equal(saLogin.status, 200);
    const saOperational = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${saLogin.body.access_token}`);
    assert.equal(saOperational.status, 403);

    console.log('✅ step4-owner-staff-login.test.ts: ALL STEP 4 CHECKS PASSED');
  } finally {
    delete process.env.PLATFORM_BASE_DOMAIN;
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ step4-owner-staff-login.test.ts FAILED:', err);
  process.exit(1);
});
