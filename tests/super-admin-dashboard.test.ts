import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-super-admin-'));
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

    const saId = 'sa-dashboard-test';
    const saPassword = 'SuperAdminPass123!';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'platform@brewdesk.test', await bcrypt.hash(saPassword, 4), 'Platform Owner', now());

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 1. Super Admin logs in
    const saLogin = await request(app)
      .post('/api/auth/super-admin/login')
      .send({ email: 'platform@brewdesk.test', password: saPassword });
    assert.equal(saLogin.status, 200);
    const saToken = saLogin.body.access_token as string;

    // 2. Super Admin creates Cafe A
    const createRes = await request(app)
      .post('/api/super-admin/cafes')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        name: 'Roast House',
        slug: 'roast-house',
        owner_name: 'Owner Roast',
        owner_email: 'owner@roasthouse.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      });
    assert.equal(createRes.status, 201);
    const cafeId = createRes.body.cafe.id as string;

    // Add a server user in Cafe A
    const serverId = 'srv-roast-1';
    db.prepare(
      `INSERT INTO users (id, cafe_id, email, password, name, role, is_active, is_super_admin, created_at)
       VALUES (?, ?, ?, ?, ?, 'server', 1, 0, ?)`,
    ).run(serverId, cafeId, 'server@roasthouse.test', await bcrypt.hash('StaffPass123!', 4), 'Server Roast', now());

    const ownerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@roasthouse.test', password: 'OwnerPass123!', cafe_slug: 'roast-house' });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.body.access_token as string;

    const serverLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'server@roasthouse.test', password: 'StaffPass123!', cafe_slug: 'roast-house' });
    assert.equal(serverLogin.status, 200);
    const serverToken = serverLogin.body.access_token as string;

    // 3. Cafe owner and server CANNOT access Super Admin routes
    assert.equal(
      (await request(app).get('/api/super-admin/overview').set('Authorization', `Bearer ${ownerToken}`)).status,
      403,
    );
    assert.equal(
      (await request(app).get('/api/super-admin/overview').set('Authorization', `Bearer ${serverToken}`)).status,
      403,
    );

    // 4. Super Admin overview, users, and audit logs include real data
    const ovRes = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(ovRes.status, 200);
    assert.ok(ovRes.body.cafes.total >= 1);
    assert.ok(ovRes.body.users.total >= 2);
    assert.ok(Array.isArray(ovRes.body.growth));

    const usersRes = await request(app)
      .get('/api/super-admin/users')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(usersRes.status, 200);
    assert.ok(usersRes.body.users.some((u: any) => u.email === 'platform@brewdesk.test'));

    // 5. Super Admin CANNOT access private cafe business data without owner approval
    const privateOrders = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(privateOrders.status, 403);

    // 6. Super Admin requests support access -> Owner approves -> Owner revokes
    const reqSupport = await request(app)
      .post(`/api/super-admin/cafes/${cafeId}/support-access`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Verify printer setup', scope: 'read_only', duration_minutes: 60 });
    assert.equal(reqSupport.status, 201);
    const reqId = reqSupport.body.request.id;

    const approveRes = await request(app)
      .post(`/api/cafe/support-access/requests/${reqId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.ok(approveRes.status === 200 || approveRes.status === 201);
    const grantId = approveRes.body.grant.id;

    const revokeRes = await request(app)
      .post(`/api/cafe/support-access/grants/${grantId}/revoke`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(revokeRes.status, 200);

    // 7. Suspend & reactivate cafe preserves data; suspended cafe cannot log in
    const suspRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeId}/status`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ status: 'suspended' });
    assert.equal(suspRes.status, 200);

    const blockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@roasthouse.test', password: 'OwnerPass123!', cafe_slug: 'roast-house' });
    assert.equal(blockedLogin.status, 403);

    const reactRes = await request(app)
      .post(`/api/super-admin/cafes/${cafeId}/status`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ status: 'active' });
    assert.equal(reactRes.status, 200);

    // 8. Soft delete -> permanent delete safeguards
    const earlyDelete = await request(app)
      .delete(`/api/super-admin/cafes/${cafeId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ confirm_slug: 'roast-house', password: saPassword });
    assert.equal(earlyDelete.status, 409);

    const softDel = await request(app)
      .post(`/api/super-admin/cafes/${cafeId}/soft-delete`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Offboarded' });
    assert.equal(softDel.status, 200);

    const permDel = await request(app)
      .delete(`/api/super-admin/cafes/${cafeId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ confirm_slug: 'roast-house', password: saPassword });
    assert.equal(permDel.status, 200);

    // 9. Audit log recorded login, creation, suspension, deletion
    const actRes = await request(app)
      .get('/api/super-admin/activity')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(actRes.status, 200);
    const actions = actRes.body.activity.map((a: any) => a.action);
    assert.ok(actions.includes('super_admin.login'));
    assert.ok(actions.includes('cafe.permanently_deleted'));

    console.log('✅ super-admin-dashboard.test.ts: ALL CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ super-admin-dashboard.test.ts FAILED:', err);
  process.exit(1);
});
