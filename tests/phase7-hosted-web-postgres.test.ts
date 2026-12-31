import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-phase7-'));
  const port = await getFreePort();
  process.env.PORT = String(port);
  process.env.TRUST_PROXY = '1';
  process.env.JWT_SECRET = 'phase7-test-secret-0123456789abcdef';
  delete process.env.DATABASE_URL;
  delete process.env.DB_ENGINE;

  const { startHostedWebApp, stopHostedWebApp } = require('../main/web-entry');
  const {
    buildPoolConfig,
    getPostgresSchemaDDL,
    withPgTenantTransaction,
    isPostgresConfigured,
  } = require('../main/db-postgres');

  try {
    // 1. Hosted boot without Electron
    assert.equal(isPostgresConfigured(), false);
    const booted = await startHostedWebApp({ dataDir: tmpDir });
    assert.equal(booted.port, port);
    assert.equal(booted.dbEngine, 'sqlite');

    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.status, 'ok');
    assert.equal(health.mode, 'hosted');
    assert.equal(health.db_engine, 'sqlite');

    const brandRes = await fetch(`http://127.0.0.1:${port}/api/auth/tenant-branding`);
    assert.equal(brandRes.status, 200);
    const brand = (await brandRes.json()) as { cafe: unknown; platform: { name: string } };
    assert.equal(brand.cafe, null);
    assert.equal(brand.platform.name, 'BrewDesk');

    // 2. PostgreSQL pool config & SSL behavior
    const localCfg = buildPoolConfig('postgres://user:pass@localhost:5432/brewdesk');
    assert.equal(localCfg.ssl, undefined);
    const prodCfg = buildPoolConfig('postgres://user:pass@db.example.com:5432/brewdesk?sslmode=require');
    assert.ok(prodCfg.ssl && typeof prodCfg.ssl === 'object');

    // 3. PostgreSQL multi-tenant DDL & RLS policies
    const ddl = getPostgresSchemaDDL().join('\n');
    assert.ok(ddl.includes('CREATE TABLE IF NOT EXISTS cafes'));
    assert.ok(ddl.includes('idx_users_cafe_email_unique'));
    assert.ok(ddl.includes('idx_users_super_admin_email_unique'));
    assert.ok(ddl.includes('idx_orders_cafe_order_number'));
    assert.ok(ddl.includes('idx_bills_cafe_bill_number'));
    assert.ok(ddl.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(ddl.includes('CREATE POLICY tenant_isolation_orders'));
    assert.ok(ddl.includes("current_setting('app.current_cafe_id', true)"));

    // 4. Tenant RLS transaction context helper (mocked pg Pool)
    const executedSql: Array<{ text: string; values?: unknown[] }> = [];
    const fakePool = {
      connect: async () => ({
        query: async (text: string, values?: unknown[]) => {
          executedSql.push({ text, values });
          return { rows: [] };
        },
        release: () => undefined,
      }),
    };
    const txOut = await withPgTenantTransaction(
      'cafe-pg-1',
      false,
      async (client: { query: (t: string) => Promise<unknown> }) => {
        await client.query('SELECT 1');
        return 'ok';
      },
      fakePool,
    );
    assert.equal(txOut, 'ok');
    assert.equal(executedSql[0].text, 'BEGIN');
    assert.ok(executedSql[1].text.includes("set_config('app.current_cafe_id'"));
    assert.deepEqual(executedSql[1].values, ['cafe-pg-1']);
    assert.ok(executedSql[2].text.includes("set_config('app.is_super_admin'"));
    assert.deepEqual(executedSql[2].values, ['false']);
    assert.equal(executedSql[executedSql.length - 1].text, 'COMMIT');

    console.log('✅ phase7-hosted-web-postgres.test.ts: ALL PHASE 7 CHECKS PASSED');
  } finally {
    await stopHostedWebApp();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ phase7-hosted-web-postgres.test.ts FAILED:', err);
  process.exit(1);
});
