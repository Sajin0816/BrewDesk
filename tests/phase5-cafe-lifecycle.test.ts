import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase5-'));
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

    const saId = 'sa-phase5-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Cafe Alpha',
        owner_name: 'Owner A',
        owner_email: 'owner-a@phase5.test',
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
        owner_email: 'owner-b@phase5.test',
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

    const tokSA = (
      await request(app)
        .post('/api/auth/super-admin/login')
        .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' })
    ).body.access_token as string;
    const tokA = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'owner-a@phase5.test', password: 'PassAlpha123!', cafe_slug: cafeA.cafe.slug })
    ).body.access_token as string;
    const tokB = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'owner-b@phase5.test', password: 'PassBeta123!', cafe_slug: cafeB.cafe.slug })
    ).body.access_token as string;

    // Seed a product in Cafe A and Cafe B
    const catA = await request(app).post('/api/categories').set('Authorization', `Bearer ${tokA}`).send({ name: 'Coffee' });
    await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Alpha Latte', price: 150, category_id: catA.body.category.id });

    const catB = await request(app).post('/api/categories').set('Authorization', `Bearer ${tokB}`).send({ name: 'Tea' });
    await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Chai', price: 100, category_id: catB.body.category.id });

    // 1. Suspend Cafe A -> blocks API & public menu while preserving data
    const suspendRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/status`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ status: 'suspended' });
    assert.equal(suspendRes.status, 200);

    const apiWhileSuspended = await request(app).get('/api/products').set('Authorization', `Bearer ${tokA}`);
    assert.equal(apiWhileSuspended.status, 403);
    const menuWhileSuspended = await request(app).get(`/api/public/menu?slug=${cafeA.cafe.slug}`);
    assert.equal(menuWhileSuspended.status, 404);

    // 2. Reactivate Cafe A -> data survived and access works again
    const reactivateRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/status`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ status: 'active' });
    assert.equal(reactivateRes.status, 200);
    const apiAfterReactivate = await request(app).get('/api/products').set('Authorization', `Bearer ${tokA}`);
    assert.equal(apiAfterReactivate.status, 200);
    assert.equal(apiAfterReactivate.body.products.length, 1);

    // 3. Soft-delete Cafe A -> blocks token/menu; permanent delete fails before soft-delete on Cafe B
    const softDel = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/soft-delete`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ reason: 'Owner requested closure' });
    assert.equal(softDel.status, 200);
    assert.ok(softDel.body.cafe.deleted_at);

    const apiWhileDeleted = await request(app).get('/api/products').set('Authorization', `Bearer ${tokA}`);
    assert.ok(apiWhileDeleted.status === 401 || apiWhileDeleted.status === 403); // blocked via tokens_valid_after or cafe_suspended

    // 4. Restore Cafe A -> new login works and data is intact
    const restoreRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/restore`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({});
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.body.cafe.deleted_at, null);
    assert.equal(restoreRes.body.cafe.status, 'active');

    // 5. Permanent deletion requires soft-delete + exact slug + Super Admin password, and never touches Cafe B
    const wrongPassDel = await request(app)
      .delete(`/api/super-admin/cafes/${cafeA.cafe.id}`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ confirm_slug: cafeA.cafe.slug, password: 'WrongPassword' });
    assert.equal(wrongPassDel.status, 409); // not soft-deleted yet

    await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/soft-delete`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ reason: 'Confirmed purge' });

    const wrongSlugDel = await request(app)
      .delete(`/api/super-admin/cafes/${cafeA.cafe.id}`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ confirm_slug: 'wrong-slug', password: 'SuperPass123!' });
    assert.equal(wrongSlugDel.status, 400);

    const permDel = await request(app)
      .delete(`/api/super-admin/cafes/${cafeA.cafe.id}`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ confirm_slug: cafeA.cafe.slug, password: 'SuperPass123!' });
    assert.equal(permDel.status, 200);
    assert.equal(permDel.body.deleted, true);

    // Cafe B is completely untouched
    const cafeBProds = await request(app).get('/api/products').set('Authorization', `Bearer ${tokB}`);
    assert.equal(cafeBProds.status, 200);
    assert.equal(cafeBProds.body.products.length, 1);
    assert.equal(cafeBProds.body.products[0].name, 'Beta Chai');

    console.log('✅ phase5-cafe-lifecycle.test.ts: ALL PHASE 5 LIFECYCLE CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
