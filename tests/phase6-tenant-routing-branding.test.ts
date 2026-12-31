import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase6-'));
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
  process.env.PLATFORM_BASE_DOMAIN = 'brewdesk.example.com';

  const express = require('express');
  const request = require('supertest');
  const { initDatabase, closeDatabase, getDatabase, upsertSettings, now } = require('../main/db');
  const { requireAuth, resolveStaticPage } = require('../main/server');
  const { registerRoutes } = require('../main/routes');
  const { createCafe, setCafeStatus, softDeleteCafe } = require('../main/services/super-admin');
  const {
    extractSlugFromHost,
    extractSlugFromPath,
    buildCafeBaseUrl,
  } = require('../main/services/tenant-host');
  const { listTableQrCodes } = require('../main/services/table-qr');
  const { runWithTenantContext } = require('../main/services/tenant-context');

  try {
    initDatabase();
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    // 1. Host & path extraction helpers
    assert.equal(extractSlugFromHost('cafe-alpha.brewdesk.example.com'), 'cafe-alpha');
    assert.equal(extractSlugFromHost('cafe-alpha.brewdesk.example.com:3001'), 'cafe-alpha');
    assert.equal(extractSlugFromHost('www.brewdesk.example.com'), null);
    assert.equal(extractSlugFromHost('admin.brewdesk.example.com'), null);
    assert.equal(extractSlugFromHost('localhost:3000'), null);
    assert.equal(extractSlugFromHost('192.168.1.50:3001'), null);
    assert.equal(extractSlugFromPath('/c/the-daily-grind'), 'the-daily-grind');
    assert.equal(extractSlugFromPath('/c/the-daily-grind/menu'), 'the-daily-grind');
    assert.equal(buildCafeBaseUrl('the-daily-grind'), 'https://the-daily-grind.brewdesk.example.com');

    // 2. Static page fallback mapping for /c/<slug> and /c/<slug>/menu
    const staticDir = fs.mkdtempSync(path.join(tmpDir, 'static-'));
    fs.mkdirSync(path.join(staticDir, 'auth', 'login'), { recursive: true });
    fs.mkdirSync(path.join(staticDir, 'menu'), { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), 'root');
    fs.writeFileSync(path.join(staticDir, 'auth', 'login', 'index.html'), 'login');
    fs.writeFileSync(path.join(staticDir, 'menu', 'index.html'), 'menu');

    assert.equal(
      resolveStaticPage(staticDir, '/c/the-daily-grind'),
      path.join(staticDir, 'auth', 'login', 'index.html'),
    );
    assert.equal(
      resolveStaticPage(staticDir, '/c/the-daily-grind/login'),
      path.join(staticDir, 'auth', 'login', 'index.html'),
    );
    assert.equal(
      resolveStaticPage(staticDir, '/c/the-daily-grind/menu'),
      path.join(staticDir, 'menu', 'index.html'),
    );

    const saId = 'sa-phase6-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Roast One',
        slug: 'roast-one',
        owner_name: 'Owner One',
        owner_email: 'shared-owner@phase6.test',
        owner_password: 'PassOne123!',
        initial_tables: 2,
        status: 'active',
        branding: { primary_color: '#112233', welcome_message: 'Welcome to Roast One' },
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Bean Two',
        slug: 'bean-two',
        owner_name: 'Owner Two',
        owner_email: 'shared-owner@phase6.test',
        owner_password: 'PassTwo123!',
        initial_tables: 2,
        status: 'active',
        branding: { primary_color: '#445566', welcome_message: 'Welcome to Bean Two' },
      },
      saId,
    );

    const ownerA = db
      .prepare('SELECT id FROM users WHERE cafe_id = ? LIMIT 1')
      .get(cafeA.cafe.id) as { id: string };
    const ownerB = db
      .prepare('SELECT id FROM users WHERE cafe_id = ? LIMIT 1')
      .get(cafeB.cafe.id) as { id: string };

    // Configure PINs for both owners so pin-users & pin-login isolation can be tested
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(
      await bcrypt.hash('1234', 4),
      ownerA.id,
    );
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(
      await bcrypt.hash('5678', 4),
      ownerB.id,
    );

    const app = express();
    app.use(express.json());
    app.use(requireAuth);
    registerRoutes(app);

    // 3. Public tenant-branding endpoint via subdomain Host and ?slug=
    const brandHostA = await request(app)
      .get('/api/auth/tenant-branding')
      .set('Host', 'roast-one.brewdesk.example.com');
    assert.equal(brandHostA.status, 200);
    assert.equal(brandHostA.body.cafe.slug, 'roast-one');
    assert.equal(brandHostA.body.cafe.branding.primary_color, '#112233');

    const brandQueryB = await request(app).get('/api/auth/tenant-branding?slug=bean-two');
    assert.equal(brandQueryB.status, 200);
    assert.equal(brandQueryB.body.cafe.slug, 'bean-two');
    assert.equal(brandQueryB.body.cafe.branding.primary_color, '#445566');

    const brandMissing = await request(app).get('/api/auth/tenant-branding?slug=does-not-exist');
    assert.equal(brandMissing.status, 404);

    // 4. Same email login resolved automatically via Host subdomain
    const loginA = await request(app)
      .post('/api/auth/login')
      .set('Host', 'roast-one.brewdesk.example.com')
      .send({ email: 'shared-owner@phase6.test', password: 'PassOne123!' });
    assert.equal(loginA.status, 200);
    assert.equal(loginA.body.user.id, ownerA.id);
    const tokA = loginA.body.access_token as string;

    const loginB = await request(app)
      .post('/api/auth/login')
      .set('Host', 'bean-two.brewdesk.example.com')
      .send({ email: 'shared-owner@phase6.test', password: 'PassTwo123!' });
    assert.equal(loginB.status, 200);
    assert.equal(loginB.body.user.id, ownerB.id);

    // 5. Host-vs-JWT mismatch rejection
    const hostMismatch = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .set('Host', 'bean-two.brewdesk.example.com');
    assert.equal(hostMismatch.status, 403);
    assert.equal(hostMismatch.body.code, 'tenant_host_mismatch');

    const hostMatch = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${tokA}`)
      .set('Host', 'roast-one.brewdesk.example.com');
    assert.equal(hostMatch.status, 200);

    // 6. PIN users & PIN login scoped by Host / slug
    const pinUsersA = await request(app)
      .get('/api/auth/pin-users')
      .set('Host', 'roast-one.brewdesk.example.com');
    assert.equal(pinUsersA.status, 200);
    assert.deepEqual(
      pinUsersA.body.users.map((u: { id: string }) => u.id),
      [ownerA.id],
    );

    const pinMismatch = await request(app)
      .post('/api/auth/pin-login')
      .set('Host', 'bean-two.brewdesk.example.com')
      .send({ user_id: ownerA.id, pin: '1234' });
    assert.equal(pinMismatch.status, 403);
    assert.equal(pinMismatch.body.code, 'tenant_host_mismatch');

    // 7. Public QR menu resolved via Host subdomain
    const publicMenuA = await request(app)
      .get('/api/public/menu')
      .set('Host', 'roast-one.brewdesk.example.com');
    assert.equal(publicMenuA.status, 200);
    assert.equal(publicMenuA.body.cafe.slug, 'roast-one');

    // 8. QR links use PLATFORM_BASE_DOMAIN when no gateway domain is connected
    const qrCodesA = runWithTenantContext(
      { userId: ownerA.id, role: 'owner', cafeId: cafeA.cafe.id, isSuperAdmin: false },
      () => listTableQrCodes(),
    );
    assert.ok(qrCodesA.length >= 1);
    assert.ok(
      qrCodesA[0].link?.startsWith('https://roast-one.brewdesk.example.com/menu?t='),
      `Unexpected QR link: ${qrCodesA[0].link}`,
    );

    // 9. Suspended & soft-deleted cafes blocked on tenant-branding and login
    setCafeStatus(cafeB.cafe.id, 'suspended', saId);
    const suspendedBrand = await request(app).get('/api/auth/tenant-branding?slug=bean-two');
    assert.equal(suspendedBrand.status, 403);
    const suspendedLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'shared-owner@phase6.test', password: 'PassTwo123!', cafe_slug: 'bean-two' });
    assert.equal(suspendedLogin.status, 403);

    softDeleteCafe(cafeB.cafe.id, saId, 'cleanup');
    const deletedBrand = await request(app).get('/api/auth/tenant-branding?slug=bean-two');
    assert.equal(deletedBrand.status, 404);

    console.log('✅ phase6-tenant-routing-branding.test.ts: ALL PHASE 6 CHECKS PASSED');
  } finally {
    delete process.env.PLATFORM_BASE_DOMAIN;
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ phase6-tenant-routing-branding.test.ts FAILED:', err);
  process.exit(1);
});
