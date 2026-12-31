import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-stage2-perf-'));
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

    const cafeA = await createCafe(
      {
        name: 'Stage2 Cafe A',
        slug: 'stage2-cafe-a',
        owner_name: 'Owner A',
        owner_email: 'owner-a@stage2.test',
        owner_password: 'OwnerPass123!',
        status: 'active',
      },
      'sa-test',
    );
    const cafeB = await createCafe(
      {
        name: 'Stage2 Cafe B',
        slug: 'stage2-cafe-b',
        owner_name: 'Owner B',
        owner_email: 'owner-b@stage2.test',
        owner_password: 'OwnerPass123!',
        status: 'active',
      },
      'sa-test',
    );

    const ts = now();
    // Seed 25 products in Cafe A and 5 in Cafe B
    const insertProduct = db.prepare(
      `INSERT INTO products (id, name, price, is_active, sort_order, cafe_id, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
    );
    for (let i = 1; i <= 25; i++) {
      insertProduct.run(
        `prod-a-${i}`,
        i <= 12 ? `Latte Variant ${String(i).padStart(2, '0')}` : `Espresso ${String(i).padStart(2, '0')}`,
        150 + i,
        i,
        cafeA.cafe.id,
        ts,
        ts,
      );
    }
    for (let i = 1; i <= 5; i++) {
      insertProduct.run(`prod-b-${i}`, `CafeB Drink ${i}`, 200, i, cafeB.cafe.id, ts, ts);
    }

    // Seed 12 staff in Cafe A and 3 in Cafe B
    const insertStaff = db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, 'hash', ?, 'server', 1, 0, ?, ?)`,
    );
    for (let i = 1; i <= 12; i++) {
      insertStaff.run(
        `staff-a-${i}`,
        i <= 6 ? `barista${i}@stage2.test` : `server${i}@stage2.test`,
        i <= 6 ? `Barista ${String(i).padStart(2, '0')}` : `Server ${String(i).padStart(2, '0')}`,
        cafeA.cafe.id,
        ts,
      );
    }
    for (let i = 1; i <= 3; i++) {
      insertStaff.run(`staff-b-${i}`, `b-staff${i}@stage2.test`, `CafeB Staff ${i}`, cafeB.cafe.id, ts);
    }

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner-a@stage2.test', password: 'OwnerPass123!', cafe_slug: cafeA.cafe.slug });
    assert.equal(loginRes.status, 200);
    const tokenA = loginRes.body.access_token as string;

    // 1. Products backward-compatible unpaginated fetch
    const allProdRes = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(allProdRes.status, 200);
    assert.equal(allProdRes.body.products.length, 25);
    assert.equal(allProdRes.body.pagination, undefined);

    // 2. Products paginated fetch (page 1 & page 2 + search + isolation)
    const prodP1 = await request(app)
      .get('/api/products?page=1&per_page=10')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(prodP1.status, 200);
    assert.equal(prodP1.body.products.length, 10);
    assert.equal(prodP1.body.pagination.total, 25);
    assert.equal(prodP1.body.pagination.total_pages, 3);
    assert.equal(prodP1.body.pagination.has_more, true);

    const prodSearch = await request(app)
      .get('/api/products?page=1&per_page=5&search=Latte')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(prodSearch.status, 200);
    assert.equal(prodSearch.body.products.length, 5);
    assert.equal(prodSearch.body.pagination.total, 12);

    const badProdPage = await request(app)
      .get('/api/products?page=0')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(badProdPage.status, 400);

    // 3. Staff backward-compatible & paginated + search + isolation
    const allStaffRes = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(allStaffRes.status, 200);
    assert.equal(allStaffRes.body.staff.length, 13); // 1 owner + 12 seeded staff

    const staffP1 = await request(app)
      .get('/api/staff?page=1&per_page=5')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(staffP1.status, 200);
    assert.equal(staffP1.body.staff.length, 5);
    assert.equal(staffP1.body.pagination.total, 13);
    assert.equal(staffP1.body.pagination.has_more, true);

    const staffSearch = await request(app)
      .get('/api/staff?page=1&per_page=10&search=Barista')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(staffSearch.status, 200);
    assert.equal(staffSearch.body.staff.length, 6);
    assert.equal(staffSearch.body.pagination.total, 6);

    console.log('✅ stage2-pagination-performance.test.ts: ALL STAGE 2 CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ stage2-pagination-performance.test.ts FAILED:', err);
  process.exit(1);
});
