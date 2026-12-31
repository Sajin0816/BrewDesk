import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-bd001-'));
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
      taxes_enabled: 'true',
    });
    const db = getDatabase();

    const saId = 'sa-bd001-test';
    db.prepare(
      `INSERT INTO users (id, email, password, name, role, is_active, is_super_admin, cafe_id, created_at)
       VALUES (?, ?, ?, ?, 'owner', 1, 1, NULL, ?)`,
    ).run(saId, 'sa@bd001.test', await bcrypt.hash('SuperPass123!', 4), 'Super Admin', now());

    const cafeA = await createCafe(
      {
        name: 'BD001 Cafe A',
        slug: 'bd001-cafe-a',
        owner_name: 'Owner A',
        owner_email: 'owner-a@bd001.test',
        owner_password: 'OwnerPass123!',
        initial_tables: 2,
        status: 'active',
      },
      saId,
    );
    const cafeB = await createCafe(
      {
        name: 'BD001 Cafe B',
        slug: 'bd001-cafe-b',
        owner_name: 'Owner B',
        owner_email: 'owner-b@bd001.test',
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

    const login = async (email: string, slug: string) => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email, password: 'OwnerPass123!', cafe_slug: slug });
      assert.equal(res.status, 200);
      return res.body.access_token as string;
    };

    const tokA = await login('owner-a@bd001.test', 'bd001-cafe-a');
    const tokB = await login('owner-b@bd001.test', 'bd001-cafe-b');

    // 1. Cafe A writes custom_charges; Cafe B must not see Cafe A's charge
    const putChargesA = await request(app)
      .put('/api/settings/charges')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        charges: [
          {
            id: 'chg-a-1',
            name: 'Cafe A Service Fee',
            value: 5,
            type: 'percentage',
            calculation_basis: 'net',
            order_types: ['dine_in', 'takeaway'],
            enabled: true,
          },
        ],
      });
    assert.equal(putChargesA.status, 200, `PUT charges failed: ${JSON.stringify(putChargesA.body)}`);

    const getChargesB = await request(app)
      .get('/api/settings/charges')
      .set('Authorization', `Bearer ${tokB}`);
    assert.equal(getChargesB.status, 200);
    const bChargeNames = (getChargesB.body?.charges ?? []).map((c: any) => c.name);
    assert.ok(
      !bChargeNames.includes('Cafe A Service Fee'),
      `BD-001 LEAK: Cafe B saw Cafe A charges: ${JSON.stringify(bChargeNames)}`,
    );

    // 2. Cafe A updates taxes_enabled to 'false'; Cafe B must keep its own value ('true')
    const putTaxA = await request(app)
      .put('/api/settings/taxes_enabled')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ value: 'false' });
    assert.equal(putTaxA.status, 200);

    const getTaxB = await request(app)
      .get('/api/settings/taxes_enabled')
      .set('Authorization', `Bearer ${tokB}`);
    assert.equal(getTaxB.status, 200);
    assert.notEqual(
      getTaxB.body?.setting?.value,
      'false',
      `BD-001 LEAK: Cafe B taxes_enabled became ${getTaxB.body?.setting?.value}`,
    );

    // 3. tax_overrides isolation: Cafe A creates an override; Cafe B must not see it
    await request(app).get('/api/tax-packs').set('Authorization', `Bearer ${tokA}`);
    const catRow = db
      .prepare('SELECT pack_version_id, category_id FROM tax_categories LIMIT 1')
      .get() as { pack_version_id: string; category_id: string } | undefined;
    assert.ok(catRow, 'Bundled tax_categories must be seeded');
    const verRow = db
      .prepare('SELECT pack_id FROM country_pack_versions WHERE id = ?')
      .get(catRow.pack_version_id) as { pack_id: string };
    const packId = verRow.pack_id;

    const postOverrideA = await request(app)
      .post('/api/tax-packs/overrides')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        pack_version_id: catRow.pack_version_id,
        entity_type: 'service_charge',
        entity_id: null,
        field_name: 'tax_behavior',
        category_id: catRow.category_id,
      });
    assert.equal(
      postOverrideA.status,
      201,
      `POST override failed: ${JSON.stringify(postOverrideA.body)}`,
    );

    const getOverridesB = await request(app)
      .get(`/api/tax-packs/${packId}`)
      .set('Authorization', `Bearer ${tokB}`);
    assert.equal(getOverridesB.status, 200);
    assert.equal(
      (getOverridesB.body?.overrides ?? []).length,
      0,
      `BD-001 LEAK: Cafe B saw Cafe A tax overrides: ${JSON.stringify(getOverridesB.body)}`,
    );

    // 4) BD-005: Product image endpoint enforces tenant isolation
    const tinyPngDataUri =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const imgProdId = 'prod-img-cafe-a';
    const cafeARow = db.prepare("SELECT id FROM cafes WHERE slug = 'bd001-cafe-a'").get() as { id: string };
    db.prepare(
      `INSERT INTO products (id, cafe_id, name, price, image_url, is_active, created_at, updated_at)
       VALUES (?, ?, 'Img Chai', 25, ?, 1, datetime('now'), datetime('now'))`,
    ).run(imgProdId, cafeARow.id, tinyPngDataUri);

    const imgSameTenant = await request(app)
      .get(`/api/products/${imgProdId}/image`)
      .set('Authorization', `Bearer ${tokA}`);
    assert.equal(imgSameTenant.status, 200, 'Cafe A should fetch its own product image');

    const imgCrossTenant = await request(app)
      .get(`/api/products/${imgProdId}/image`)
      .set('Authorization', `Bearer ${tokB}`);
    assert.equal(imgCrossTenant.status, 404, 'BD-005: Cafe B must not fetch Cafe A product image');

    // 5) PostgreSQL DDL sanity: tables must be defined before their indexes and referenced columns must exist
    const { getPostgresSchemaDDL } = await import('../main/db-postgres');
    const ddl = getPostgresSchemaDDL();
    const channelTableIdx = ddl.findIndex((s) => s.includes('CREATE TABLE IF NOT EXISTS channel_orders'));
    const channelIndexIdx = ddl.findIndex((s) => s.includes('idx_channel_orders_cafe_status_received'));
    assert.ok(channelTableIdx >= 0 && channelIndexIdx > channelTableIdx, 'channel_orders table must precede its index');
    const productsTableStmt = ddl.find((s) => s.includes('CREATE TABLE IF NOT EXISTS products'));
    assert.ok(productsTableStmt?.includes('sort_order'), 'products PostgreSQL table must include sort_order');

    console.log('✅ stage1-bd001-settings-tax-isolation.test.ts: ALL CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ stage1-bd001-settings-tax-isolation.test.ts FAILED:', err);
  process.exit(1);
});
