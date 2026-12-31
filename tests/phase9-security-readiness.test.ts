import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase9-'));
  const port = await getFreePort();
  process.env.PORT = String(port);
  process.env.FLO_USER_DATA_DIR = tmpDir;
  process.env.FLO_E2E_DB_PATH = path.join(tmpDir, 'flo.db');
  process.env.JWT_SECRET = 'phase9-security-secret-0123456789abcdef';
  delete process.env.DATABASE_URL;
  delete process.env.DB_ENGINE;

  const { startHostedWebApp, stopHostedWebApp } = require('../main/web-entry');

  try {
    await startHostedWebApp({ dataDir: tmpDir });
    const { getDatabase, upsertSettings, now } = require('../main/db');
    const { createCafe } = require('../main/services/super-admin');
    upsertSettings({
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      setup_completed: 'true',
    });
    const db = getDatabase();

    // 1. Security headers check on live hosted server
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('x-powered-by'), null);

    // 2. Create Super Admin + Cafe A + Cafe B
    const saId = 'sa-phase9-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa9@brewdesk.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'Sec Cafe A',
        owner_name: 'Owner A',
        owner_email: 'owner-a@phase9.test',
        owner_password: 'PassAlpha123!',
        initial_tables: 1,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'Sec Cafe B',
        owner_name: 'Owner B',
        owner_email: 'owner-b@phase9.test',
        owner_password: 'PassBeta123!',
        initial_tables: 1,
        status: 'active',
      },
      saId,
    );

    const base = `http://127.0.0.1:${port}/api`;
    const login = async (url: string, body: Record<string, unknown>) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200);
      const data = (await r.json()) as { access_token: string };
      return data.access_token;
    };

    const tokSA = await login(`${base}/auth/super-admin/login`, {
      email: 'sa9@brewdesk.test',
      password: 'SuperPass123!',
    });
    const tokA = await login(`${base}/auth/login`, {
      email: 'owner-a@phase9.test',
      password: 'PassAlpha123!',
      cafe_slug: cafeA.cafe.slug,
    });
    const tokB = await login(`${base}/auth/login`, {
      email: 'owner-b@phase9.test',
      password: 'PassBeta123!',
      cafe_slug: cafeB.cafe.slug,
    });

    // 3. Client-supplied cafe_id spoofing ignored; Cafe A creates customer & expense
    const custRes = await fetch(`${base}/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokA}`,
      },
      body: JSON.stringify({
        name: 'Alice Secret',
        phone: '+919876543210',
        cafe_id: cafeB.cafe.id, // spoof attempt
      }),
    });
    assert.equal(custRes.status, 201);
    const custData = (await custRes.json()) as { customer: { id: string; cafe_id: string } };
    assert.equal(custData.customer.cafe_id, cafeA.cafe.id);

    // Cafe B cannot list or read Cafe A's customer
    const listCustB = await fetch(`${base}/customers`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });
    assert.equal(listCustB.status, 200);
    const listCustBJson = (await listCustB.json()) as { data: Array<{ id: string }> };
    assert.equal(
      listCustBJson.data.some((c) => c.id === custData.customer.id),
      false,
    );

    const idorCustB = await fetch(`${base}/customers/${custData.customer.id}`, {
      headers: { Authorization: `Bearer ${tokB}` },
    });
    assert.equal(idorCustB.status, 404);

    // 4. Super Admin blocked from operational endpoints without grant
    for (const p of ['/customers', '/expenses', '/supplies', '/reports/sales', '/subscriptions/current']) {
      const r = await fetch(`${base}${p}`, {
        headers: { Authorization: `Bearer ${tokSA}` },
      });
      assert.equal(r.status, 403, `Expected 403 for Super Admin on ${p}, got ${r.status}`);
    }

    // 5. Credential redaction check
    const staffA = await fetch(`${base}/staff`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    assert.equal(staffA.status, 200);
    const staffText = await staffA.text();
    assert.equal(staffText.includes('pin_hash'), false);
    assert.equal(staffText.includes('$2a$'), false);
    assert.equal(staffText.includes('$2b$'), false);

    console.log('✅ phase9-security-readiness.test.ts: ALL PHASE 9 CHECKS PASSED');
  } finally {
    await stopHostedWebApp();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ phase9-security-readiness.test.ts FAILED:', err);
  process.exit(1);
});
