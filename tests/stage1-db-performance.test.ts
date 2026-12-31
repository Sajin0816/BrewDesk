import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-stage1-perf-'));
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
  const { initDatabase, closeDatabase, getDatabase, now } = require('../main/db');
  const { getPostgresSchemaDDL } = require('../main/db-postgres');

  try {
    initDatabase();
    const db = getDatabase();

    // 1. Verify all composite tenant-scoped indexes exist
    const expectedIndexes = [
      'idx_orders_cafe_created',
      'idx_orders_cafe_status_created',
      'idx_bills_cafe_created',
      'idx_bills_cafe_order',
      'idx_products_cafe_active',
      'idx_categories_cafe_active',
      'idx_customers_cafe_phone',
      'idx_customers_cafe_created',
      'idx_expenses_cafe_created',
      'idx_audit_log_cafe_created',
      'idx_channel_orders_cafe_status_received',
    ];

    const actualIndexes = new Set(
      (
        db
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'`)
          .all() as { name: string }[]
      ).map((r) => r.name),
    );
    for (const idx of expectedIndexes) {
      assert.ok(actualIndexes.has(idx), `Missing composite index: ${idx}`);
    }

    // 2. Verify PostgreSQL DDL parity for core composite indexes
    const pgDdl = getPostgresSchemaDDL().join('\n');
    for (const idx of [
      'idx_orders_cafe_created',
      'idx_orders_cafe_status_created',
      'idx_bills_cafe_created',
      'idx_bills_cafe_order',
      'idx_products_cafe_active',
      'idx_categories_cafe_active',
      'idx_channel_orders_cafe_status_received',
    ]) {
      assert.ok(pgDdl.includes(idx), `Missing Postgres index in DDL: ${idx}`);
    }

    // 3. Seed 2 cafes with 1,000 orders + bills each to inspect query plans & timings
    const ts = now();
    db.prepare(
      `INSERT INTO cafes (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`,
    ).run('cafe-a', 'Cafe A', 'cafe-a', ts, ts);
    db.prepare(
      `INSERT INTO cafes (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`,
    ).run('cafe-b', 'Cafe B', 'cafe-b', ts, ts);

    const insertOrder = db.prepare(
      `INSERT INTO orders (order_number, type, status, subtotal, total, cafe_id, created_at, updated_at)
       VALUES (?, 'dine_in', ?, 100, 100, ?, ?, ?)`,
    );
    const insertBill = db.prepare(
      `INSERT INTO bills (bill_number, order_id, subtotal, total, cafe_id, created_at, updated_at)
       VALUES (?, ?, 100, 100, ?, ?, ?)`,
    );

    const writeStart = performance.now();
    db.transaction(() => {
      for (let i = 0; i < 1000; i++) {
        const cafeId = i % 2 === 0 ? 'cafe-a' : 'cafe-b';
        const status = i % 3 === 0 ? 'pending' : 'completed';
        const stamp = `2026-12-${String((i % 28) + 1).padStart(2, '0')} 10:${String(i % 60).padStart(2, '0')}:00`;
        const res = insertOrder.run(`ORD-${i}`, status, cafeId, stamp, stamp);
        insertBill.run(`BILL-${i}`, res.lastInsertRowid, cafeId, stamp, stamp);
      }
    })();
    const writeMs = performance.now() - writeStart;

    // 4. Verify EXPLAIN QUERY PLAN uses composite indexes without TEMP B-TREE sort
    const explain = (sql: string, ...params: unknown[]) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[])
        .map((r) => r.detail)
        .join(' | ');

    const ordersPlan = explain(
      `SELECT id, order_number, created_at FROM orders WHERE cafe_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
      'cafe-a',
    );
    assert.ok(ordersPlan.includes('idx_orders_cafe_created'), `Unexpected orders plan: ${ordersPlan}`);
    assert.ok(!ordersPlan.includes('TEMP B-TREE'), `Orders plan still uses TEMP B-TREE: ${ordersPlan}`);

    const ordersStatusPlan = explain(
      `SELECT id, status, created_at FROM orders WHERE cafe_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50`,
      'cafe-a',
      'pending',
    );
    assert.ok(
      ordersStatusPlan.includes('idx_orders_cafe_status_created'),
      `Unexpected orders status plan: ${ordersStatusPlan}`,
    );
    assert.ok(
      !ordersStatusPlan.includes('TEMP B-TREE'),
      `Orders status plan still uses TEMP B-TREE: ${ordersStatusPlan}`,
    );

    const billsPlan = explain(
      `SELECT id, bill_number, created_at FROM bills WHERE cafe_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
      'cafe-a',
    );
    assert.ok(billsPlan.includes('idx_bills_cafe_created'), `Unexpected bills plan: ${billsPlan}`);
    assert.ok(!billsPlan.includes('TEMP B-TREE'), `Bills plan still uses TEMP B-TREE: ${billsPlan}`);

    // 5. Measure read latency and verify tenant isolation
    const readStart = performance.now();
    const cafeARows = db
      .prepare(
        `SELECT id, cafe_id FROM orders WHERE cafe_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
      )
      .all('cafe-a') as { id: number; cafe_id: string }[];
    const readMs = performance.now() - readStart;

    assert.equal(cafeARows.length, 50);
    assert.ok(cafeARows.every((r) => r.cafe_id === 'cafe-a'), 'Cross-tenant leak detected');
    assert.ok(readMs < 50, `Expected fast indexed read (<50ms), got ${readMs.toFixed(2)}ms`);

    console.log(
      `✅ stage1-db-performance.test.ts PASSED (1000-row txn write=${writeMs.toFixed(1)}ms, 50-row indexed read=${readMs.toFixed(2)}ms)`,
    );
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ stage1-db-performance.test.ts FAILED:', err);
  process.exit(1);
});
