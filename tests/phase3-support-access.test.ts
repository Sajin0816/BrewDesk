import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase3-'));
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

    const saId = 'sa-phase3-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Cafe Alpha',
        owner_name: 'Owner Alpha',
        owner_email: 'owner-a@phase3.test',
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
        owner_email: 'owner-b@phase3.test',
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
        .send({ email: 'owner-a@phase3.test', password: 'PassAlpha123!', cafe_slug: cafeA.cafe.slug })
    ).body.access_token as string;
    const tokB = (
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'owner-b@phase3.test', password: 'PassBeta123!', cafe_slug: cafeB.cafe.slug })
    ).body.access_token as string;
    const tokSA = (
      await request(app)
        .post('/api/auth/super-admin/login')
        .send({ email: 'sa@brewdesk.test', password: 'SuperPass123!' })
    ).body.access_token as string;

    // Seed 1 product in Cafe A and 1 in Cafe B
    const catA = await request(app).post('/api/categories').set('Authorization', `Bearer ${tokA}`).send({ name: 'Coffee' });
    const prodA = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ name: 'Alpha Roast', price: 140, category_id: catA.body.category.id });
    const prodAId = prodA.body.product.id as string;

    const catB = await request(app).post('/api/categories').set('Authorization', `Bearer ${tokB}`).send({ name: 'Tea' });
    const prodB = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokB}`)
      .send({ name: 'Beta Chai', price: 90, category_id: catB.body.category.id });
    const prodBId = prodB.body.product.id as string;

    // 1. Without grant, Super Admin is blocked (403)
    const deniedBefore = await request(app).get('/api/products').set('Authorization', `Bearer ${tokSA}`);
    assert.equal(deniedBefore.status, 403);

    // 2. Super Admin requests read_only support access for Cafe A
    const reqRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/support-access`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ reason: 'Investigating receipt formatting', scope: 'read_only', duration_minutes: 30 });
    assert.equal(reqRes.status, 201);
    const reqId = reqRes.body.request.id as string;

    // 3. Cafe B owner cannot approve Cafe A's request
    const crossApprove = await request(app)
      .post(`/api/cafe/support-access/requests/${reqId}/approve`)
      .set('Authorization', `Bearer ${tokB}`)
      .send({});
    assert.equal(crossApprove.status, 404);

    // 4. Cafe A owner views and approves the request
    const listCafeA = await request(app).get('/api/cafe/support-access').set('Authorization', `Bearer ${tokA}`);
    assert.equal(listCafeA.status, 200);
    assert.equal(listCafeA.body.requests.length, 1);

    const approveRes = await request(app)
      .post(`/api/cafe/support-access/requests/${reqId}/approve`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ duration_minutes: 15 });
    assert.equal(approveRes.status, 201);
    const grantId = approveRes.body.grant.id as string;

    // 5. Super Admin can read Cafe A's products with x-support-grant-id, but NOT Cafe B's, and cannot mutate under read_only
    const saReadA = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokSA}`)
      .set('x-support-grant-id', grantId);
    assert.equal(saReadA.status, 200);
    assert.equal(saReadA.body.products.length, 1);
    assert.equal(saReadA.body.products[0].id, prodAId);

    const saReadB = await request(app)
      .put(`/api/products/${prodBId}`)
      .set('Authorization', `Bearer ${tokSA}`)
      .set('x-support-grant-id', grantId)
      .send({ price: 999 });
    assert.equal(saReadB.status, 403);

    const saMutateA = await request(app)
      .put(`/api/products/${prodAId}`)
      .set('Authorization', `Bearer ${tokSA}`)
      .set('x-support-grant-id', grantId)
      .send({ price: 999 });
    assert.equal(saMutateA.status, 403);

    // 6. Owner revokes grant -> immediate 403
    const revokeRes = await request(app)
      .post(`/api/cafe/support-access/grants/${grantId}/revoke`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({});
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokSA}`)
      .set('x-support-grant-id', grantId);
    assert.equal(afterRevoke.status, 403);

    // 7. Expired grant -> 403
    const req2 = await request(app)
      .post(`/api/super-admin/cafes/${cafeA.cafe.id}/support-access`)
      .set('Authorization', `Bearer ${tokSA}`)
      .send({ reason: 'Check menu sync', scope: 'read_only', duration_minutes: 10 });
    const app2 = await request(app)
      .post(`/api/cafe/support-access/requests/${req2.body.request.id}/approve`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({});
    const grant2Id = app2.body.grant.id as string;
    db.prepare('UPDATE support_access_grants SET expires_at = ? WHERE id = ?').run(
      new Date(Date.now() - 60_000).toISOString(),
      grant2Id,
    );
    const afterExpiry = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokSA}`)
      .set('x-support-grant-id', grant2Id);
    assert.equal(afterExpiry.status, 403);

    // 8. Verify audit trail recorded in platform_audit_logs
    const auditActions = (
      db
        .prepare('SELECT action FROM platform_audit_logs WHERE cafe_id = ?')
        .all(cafeA.cafe.id) as { action: string }[]
    ).map((r) => r.action);
    for (const expected of [
      'support_access.requested',
      'support_access.approved',
      'support_access.action',
      'support_access.revoked',
    ]) {
      assert.ok(auditActions.includes(expected), `Missing audit action ${expected}`);
    }

    console.log('✅ phase3-support-access.test.ts: ALL PHASE 3 SUPPORT ACCESS CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
