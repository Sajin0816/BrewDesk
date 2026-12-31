import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase2-'));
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

    const saId = 'sa-phase2-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Cafe Phase2',
        owner_name: 'Owner Phase2',
        owner_email: 'owner@phase2.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 1. Cafe owner is rejected by /api/auth/super-admin/login
    const ownerSaLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'owner@phase2.test', password: 'OwnerPass123!' });
    assert.equal(ownerSaLogin.status, 401);

    // 2. Super Admin is rejected by cafe-scoped /api/auth/login with cafe_slug
    const saCafeLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(saCafeLogin.status, 401);

    // 3. Super Admin succeeds on /api/auth/super-admin/login with cafe_id = null
    const saLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' });
    assert.equal(saLogin.status, 200);
    const tokSA = saLogin.body.access_token as string;
    assert.equal(saLogin.body.user.is_super_admin, true);
    assert.equal(saLogin.body.tenants[0].cafe_id, null);

    // 4. Super Admin cafe list & detail do NOT expose operational data
    const listRes = await request(app)
      .get('/api/super-admin/cafes')
      .set('Authorization', `Bearer ${tokSA}`);
    assert.equal(listRes.status, 200);
    const listedCafe = listRes.body.cafes[0];
    assert.equal('menu_items_count' in listedCafe, false);
    assert.equal('tables_count' in listedCafe, false);
    assert.equal('active_qr_count' in listedCafe, false);

    const detailRes = await request(app)
      .get(`/api/super-admin/cafes/${cafeA.cafe.id}`)
      .set('Authorization', `Bearer ${tokSA}`);
    assert.equal(detailRes.status, 200);
    assert.equal('counts' in detailRes.body, false);
    assert.equal('staff' in detailRes.body, false);
    assert.ok(Array.isArray(detailRes.body.owners));

    // 5. Super Admin receives 403 on operational cafe endpoints by default
    for (const ep of [
      '/api/products',
      '/api/orders',
      '/api/bills',
      '/api/customers',
      '/api/expenses',
      '/api/supplies',
      '/api/staff',
      '/api/reports/daily-stats',
      '/api/settings',
    ]) {
      const r = await request(app).get(ep).set('Authorization', `Bearer ${tokSA}`);
      assert.equal(r.status, 403, `Expected 403 for Super Admin GET ${ep}, got ${r.status}`);
    }

    console.log('✅ phase2-super-admin-boundary.test.ts: ALL PHASE 2 BOUNDARY CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
