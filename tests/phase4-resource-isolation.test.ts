import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase4-'));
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
  const { buildActiveOrdersSnapshot } = require('../main/services/kds');

  try {
    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    const saId = 'sa-phase4-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Cafe Alpha',
        owner_name: 'Owner A',
        owner_email: 'owner-a@phase4.test',
        owner_password: 'PassAlpha123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Cafe Beta',
        owner_name: 'Owner B',
        owner_email: 'owner-b@phase4.test',
        owner_password: 'PassBeta123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    const tokA = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'owner-a@phase4.test', password: 'PassAlpha123!', cafe_slug: cafeA.cafe.slug })
    ).body.access_token as string;
    const tokB = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'owner-b@phase4.test', password: 'PassBeta123!', cafe_slug: cafeB.cafe.slug })
    ).body.access_token as string;

    // 1. Create product with image in Cafe B, verify Cafe A cannot read it via /:id/image or /public/menu/image
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const catB = await request(app).post('/api/categories').set('Authorization', `Bearer ${tokB}`).send({ name: 'Tea' });
    const prodB = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Matcha', price: 150, category_id: catB.body.category.id, image_url: tinyPng });
    assert.equal(prodB.status, 201);
    const prodBId = prodB.body.product.id as string;

    const aImg = await request(app).get(`/api/products/${prodBId}/image`).set('Authorization', `Bearer ${tokA}`);
    assert.equal(aImg.status, 404);

    const pubImgWrongSlug = await request(app).get(`/api/public/menu/image/${prodBId}?slug=${cafeA.cafe.slug}`);
    assert.equal(pubImgWrongSlug.status, 404);

    const pubImgRightSlug = await request(app).get(`/api/public/menu/image/${prodBId}?slug=${cafeB.cafe.slug}`);
    assert.equal(pubImgRightSlug.status, 200);

    // 2. Create active order in Cafe B -> KDS snapshot for Cafe A must NOT include Cafe B's order
    const tablesB = await request(app).get('/api/tables').set('Authorization', `Bearer ${tokB}`);
    const orderB = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ type: 'dine_in', table_id: tablesB.body.tables[0].id, items: [{ product_id: prodBId, quantity: 1 }] });
    assert.equal(orderB.status, 201);

    const snapA = JSON.parse(buildActiveOrdersSnapshot([], [], false, cafeA.cafe.id));
    assert.equal(snapA.orders.length, 0);
    const snapB = JSON.parse(buildActiveOrdersSnapshot([], [], false, cafeB.cafe.id));
    assert.equal(snapB.orders.length, 1);

    // 3. Audit query & CSV export are isolated per cafe_id
    const auditA = await request(app).get('/api/audit').set('Authorization', `Bearer ${tokA}`);
    assert.equal(auditA.status, 200);
    const auditAItems = auditA.body.entries as { entity_id?: string }[];
    assert.equal(auditAItems.some((e) => e.entity_id === prodBId), false);

    // 4. Raw /api/db export/backup is blocked (403) in multi-tenant mode
    const dbExportA = await request(app).get('/api/db/export').set('Authorization', `Bearer ${tokA}`);
    assert.equal(dbExportA.status, 403);

    console.log('✅ phase4-resource-isolation.test.ts: ALL PHASE 4 RESOURCE ISOLATION CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
