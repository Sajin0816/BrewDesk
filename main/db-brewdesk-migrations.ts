/**
 * BrewDesk multi-tenant SaaS schema migration (v171).
 * Adds cafes, onboarding_payments (one-time INR 15,000 fee), platform_settings,
 * platform_audit_logs, cafe_settings, and tenant-scoping cafe_id columns
 * without destroying or resetting existing single-cafe data.
 */
import type Database from 'better-sqlite3';

function columnExists(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((row) => row.name === column);
}

function addColumnIfMissing(
  db: Database.Database,
  table: string,
  column: string,
  definition: string,
): void {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function brewdeskMigration171(getDb: () => Database.Database) {
  return [
    {
      version: 171,
      name: 'add_brewdesk_multi_tenant_saas',
      up: () => {
        const db = getDb();
        const ts = new Date().toISOString().slice(0, 19).replace('T', ' ');

        db.exec(`
          CREATE TABLE IF NOT EXISTS cafes (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT,
            location TEXT,
            address TEXT,
            phone TEXT,
            email TEXT,
            opening_hours TEXT,
            currency TEXT NOT NULL DEFAULT 'INR',
            status TEXT NOT NULL DEFAULT 'active'
              CHECK (status IN ('pending', 'active', 'suspended', 'inactive')),
            branding_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_cafes_slug ON cafes(slug);
          CREATE INDEX IF NOT EXISTS idx_cafes_status ON cafes(status);

          CREATE TABLE IF NOT EXISTS onboarding_payments (
            id TEXT PRIMARY KEY,
            cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
            amount INTEGER NOT NULL DEFAULT 15000,
            currency TEXT NOT NULL DEFAULT 'INR',
            status TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'paid', 'cancelled')),
            reference_id TEXT,
            notes TEXT,
            paid_at TEXT,
            recorded_by TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_onboarding_payments_cafe
            ON onboarding_payments(cafe_id, created_at);
          CREATE INDEX IF NOT EXISTS idx_onboarding_payments_status
            ON onboarding_payments(status);

          CREATE TABLE IF NOT EXISTS platform_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS platform_audit_logs (
            id TEXT PRIMARY KEY,
            actor_id TEXT,
            action TEXT NOT NULL,
            cafe_id TEXT,
            details_json TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_platform_audit_created
            ON platform_audit_logs(created_at DESC);

          CREATE TABLE IF NOT EXISTS cafe_settings (
            cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
            key TEXT NOT NULL,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (cafe_id, key)
          );
        `);

        // Default platform settings (one-time ₹15,000 onboarding fee, no recurring subscriptions).
        const upsertPlatform = db.prepare(
          `INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)`,
        );
        upsertPlatform.run('platform_name', 'BrewDesk', ts);
        upsertPlatform.run('platform_tagline', 'Less Managing, More Brewing.', ts);
        upsertPlatform.run('onboarding_fee_inr', '15000', ts);
        upsertPlatform.run('support_email', 'support@brewdesk.in', ts);
        upsertPlatform.run('support_phone', '', ts);
        upsertPlatform.run('default_currency', 'INR', ts);

        // Tenant-scoping columns on existing core tables.
        addColumnIfMissing(db, 'users', 'cafe_id', 'TEXT');
        addColumnIfMissing(db, 'users', 'is_super_admin', 'INTEGER NOT NULL DEFAULT 0');

        const scopedTables = [
          'categories',
          'products',
          'addon_groups',
          'tables',
          'table_qr_codes',
          'orders',
          'channel_orders',
          'table_assists',
        ];
        for (const table of scopedTables) {
          addColumnIfMissing(db, table, 'cafe_id', 'TEXT');
          db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_cafe_id ON ${table}(cafe_id)`);
        }
        db.exec(`CREATE INDEX IF NOT EXISTS idx_users_cafe_id ON users(cafe_id)`);

        // Safely backfill existing single-cafe data (if any) into an initial default cafe.
        const existingUserCount = (
          db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }
        ).n;
        const existingProductCount = (
          db.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number }
        ).n;

        if (existingUserCount > 0 || existingProductCount > 0) {
          const businessNameRow = db
            .prepare(`SELECT value FROM settings WHERE key = 'business_name'`)
            .get() as { value?: string } | undefined;
          const currencyRow = db
            .prepare(`SELECT value FROM settings WHERE key = 'currency'`)
            .get() as { value?: string } | undefined;
          const defaultCafeId = 'default-cafe';
          db.prepare(
            `INSERT OR IGNORE INTO cafes (id, slug, name, currency, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?)`,
          ).run(
            defaultCafeId,
            'default-cafe',
            businessNameRow?.value || 'Default Cafe',
            currencyRow?.value || 'INR',
            ts,
            ts,
          );

          db.prepare(`UPDATE users SET cafe_id = ? WHERE cafe_id IS NULL AND is_super_admin = 0`).run(
            defaultCafeId,
          );
          for (const table of scopedTables) {
            db.prepare(`UPDATE ${table} SET cafe_id = ? WHERE cafe_id IS NULL`).run(defaultCafeId);
          }
        }
      },
    },
    {
      version: 172,
      name: 'scope_tables_number_unique_per_cafe',
      up: () => {
        const db = getDb();
        const tbl = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tables'`)
          .get() as { sql?: string } | undefined;
        if (!tbl?.sql || !/\bnumber\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(tbl.sql)) return;

        const cols = (
          db.prepare(`PRAGMA table_info(tables)`).all() as { name: string }[]
        ).map((c) => c.name);
        const colList = cols.join(', ');
        const newSql = tbl.sql
          .replace(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?tables["'`]?/i, 'CREATE TABLE tables_new')
          .replace(/\bnumber\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i, 'number TEXT NOT NULL');

        db.pragma('foreign_keys = OFF');
        try {
          db.exec(newSql);
          db.exec(`INSERT INTO tables_new (${colList}) SELECT ${colList} FROM tables`);
          db.exec(`DROP TABLE tables`);
          db.exec(`ALTER TABLE tables_new RENAME TO tables`);
          db.exec(`CREATE INDEX IF NOT EXISTS idx_tables_cafe_id ON tables(cafe_id)`);
          db.exec(
            `CREATE UNIQUE INDEX IF NOT EXISTS idx_tables_cafe_number ON tables(COALESCE(cafe_id, ''), number)`,
          );
        } finally {
          db.pragma('foreign_keys = ON');
        }
      },
    },
    {
      version: 173,
      name: 'phase1_tenant_isolation_and_per_cafe_uniqueness',
      up: () => {
        const db = getDb();

        // 1. Add cafe_id + index to all remaining tenant-owned tables.
        const tenantTables = [
          'order_items',
          'order_item_addons',
          'order_audit_log',
          'order_drive_through',
          'held_orders',
          'bills',
          'bill_items',
          'refunds',
          'kot_print_failures',
          'cash_sessions',
          'cash_closures',
          'cash_closure_reviews',
          'cash_drawer_movements',
          'customers',
          'customer_vehicles',
          'coupons',
          'coupon_codes',
          'coupon_redemptions',
          'inventory_movements',
          'supplies',
          'supply_movements',
          'inventory_csv_batches',
          'expenses',
          'expense_categories',
          'expense_payments',
          'expense_mutations',
          'recipes',
          'recipe_items',
          'kitchen_stations',
          'station_users',
          'printers',
          'merchant_print_templates',
          'installed_print_templates',
          'role_menu_access',
          'user_menu_access',
          'kds_pairing_tokens',
          'customer_display_tokens',
          'audit_log',
          'whatsapp_messages',
          'whatsapp_message_attempts',
          'whatsapp_blocklist',
          'partner_connections',
          'partner_menu_mappings',
          'partner_order_meta',
          'partner_order_money',
          'partner_pending_orders',
          'partner_push_queue',
          'partner_rider_cash',
          'partner_rider_cash_movements',
          'ai_conversations',
          'ai_messages',
          'ai_proposals',
          'ai_confirmations',
          'ai_tool_calls',
          'ai_usage',
          'ai_batches',
          'ai_generated_assets',
          'ai_mcp_tokens',
          'payment_methods',
          'manual_payment_methods',
          'counters',
          'print_logs',
          'tax_categories',
          'tax_rules',
          'tax_overrides',
        ];
        for (const table of tenantTables) {
          const exists = db
            .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
            .get(table);
          if (!exists) continue;
          addColumnIfMissing(db, table, 'cafe_id', 'TEXT');
          db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_cafe_id ON ${table}(cafe_id)`);
        }

        // 2. Backfill child tables from parent FKs first.
        db.exec(`
          UPDATE orders
          SET cafe_id = (SELECT u.cafe_id FROM users u WHERE u.id = orders.user_id)
          WHERE cafe_id IS NULL AND user_id IS NOT NULL;
        `);
        db.exec(`
          UPDATE order_items
          SET cafe_id = (SELECT o.cafe_id FROM orders o WHERE o.id = order_items.order_id)
          WHERE cafe_id IS NULL;
        `);
        db.exec(`
          UPDATE bills
          SET cafe_id = (SELECT o.cafe_id FROM orders o WHERE o.id = bills.order_id)
          WHERE cafe_id IS NULL;
        `);
        db.exec(`
          UPDATE bill_items
          SET cafe_id = (SELECT b.cafe_id FROM bills b WHERE b.id = bill_items.bill_id)
          WHERE cafe_id IS NULL;
        `);
        if (columnExists(db, 'refunds', 'bill_id')) {
          db.exec(`
            UPDATE refunds
            SET cafe_id = (SELECT b.cafe_id FROM bills b WHERE b.id = refunds.bill_id)
            WHERE cafe_id IS NULL;
          `);
        }
        db.exec(`
          UPDATE coupon_codes
          SET cafe_id = (SELECT c.cafe_id FROM coupons c WHERE c.id = coupon_codes.coupon_id)
          WHERE cafe_id IS NULL;
        `);

        // If there is exactly one cafe (legacy single-cafe install), assign remaining NULL cafe_id rows to it.
        const cafes = db.prepare(`SELECT id FROM cafes`).all() as { id: string }[];
        if (cafes.length === 1) {
          const soleCafeId = cafes[0].id;
          for (const table of [
            'categories',
            'products',
            'addon_groups',
            'tables',
            'table_qr_codes',
            'orders',
            'channel_orders',
            'table_assists',
            ...tenantTables.filter((t) => t !== 'audit_log'),
          ]) {
            const exists = db
              .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
              .get(table);
            if (!exists) continue;
            db.prepare(`UPDATE ${table} SET cafe_id = ? WHERE cafe_id IS NULL`).run(soleCafeId);
          }
          db.prepare(
            `UPDATE users SET cafe_id = ? WHERE cafe_id IS NULL AND is_super_admin = 0`,
          ).run(soleCafeId);
        }

        // 3. Fix table_qr_codes counter uniqueness to be per-cafe.
        const qrIndexes = db
          .prepare(
            `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'table_qr_codes'`,
          )
          .all() as { name: string; sql: string | null }[];
        for (const idx of qrIndexes) {
          if (idx.sql && /\bkind\b/i.test(idx.sql) && !/\bcafe_id\b/i.test(idx.sql)) {
            db.exec(`DROP INDEX IF EXISTS "${idx.name}"`);
          }
        }
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_table_qr_counter_per_cafe ON table_qr_codes(COALESCE(cafe_id, ''), kind) WHERE kind = 'counter'`,
        );

        // 4. Rebuild users to replace global email UNIQUE with per-cafe email uniqueness.
        const usersRow = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
          .get() as { sql?: string } | undefined;
        if (usersRow?.sql && /\bemail\s+TEXT\s+UNIQUE\b/i.test(usersRow.sql)) {
          const cols = (
            db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[]
          ).map((c) => c.name);
          const colList = cols.join(', ');
          const newSql = usersRow.sql
            .replace(
              /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?users["'`]?/i,
              'CREATE TABLE users_new',
            )
            .replace(/\bemail\s+TEXT\s+UNIQUE\b/i, 'email TEXT');
          db.pragma('foreign_keys = OFF');
          try {
            db.exec(newSql);
            db.exec(`INSERT INTO users_new (${colList}) SELECT ${colList} FROM users`);
            db.exec(`DROP TABLE users`);
            db.exec(`ALTER TABLE users_new RENAME TO users`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_users_cafe_id ON users(cafe_id)`);
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cafe_email ON users(cafe_id, lower(trim(email))) WHERE is_super_admin = 0 AND email IS NOT NULL`,
        );
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_superadmin_email ON users(lower(trim(email))) WHERE is_super_admin = 1 AND email IS NOT NULL`,
        );

        // 5. Rebuild orders to replace global order_number UNIQUE with (cafe_id, order_number).
        const ordersRow = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'`)
          .get() as { sql?: string } | undefined;
        if (ordersRow?.sql && /\border_number\s+TEXT\s+UNIQUE\s+NOT\s+NULL\b/i.test(ordersRow.sql)) {
          const cols = (
            db.prepare(`PRAGMA table_info(orders)`).all() as { name: string }[]
          ).map((c) => c.name);
          const colList = cols.join(', ');
          const newSql = ordersRow.sql
            .replace(
              /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?orders["'`]?/i,
              'CREATE TABLE orders_new',
            )
            .replace(/\border_number\s+TEXT\s+UNIQUE\s+NOT\s+NULL\b/i, 'order_number TEXT NOT NULL');
          db.pragma('foreign_keys = OFF');
          try {
            db.exec(newSql);
            db.exec(`INSERT INTO orders_new (${colList}) SELECT ${colList} FROM orders`);
            db.exec(`DROP TABLE orders`);
            db.exec(`ALTER TABLE orders_new RENAME TO orders`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_cafe_id ON orders(cafe_id)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_table_id ON orders(table_id)`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(type)`);
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_cafe_order_number ON orders(COALESCE(cafe_id, ''), order_number)`,
        );

        // 6. Rebuild bills to replace global bill_number UNIQUE with (cafe_id, bill_number).
        const billsRow = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bills'`)
          .get() as { sql?: string } | undefined;
        if (billsRow?.sql && /\bbill_number\s+TEXT\s+UNIQUE\s+NOT\s+NULL\b/i.test(billsRow.sql)) {
          const cols = (
            db.prepare(`PRAGMA table_info(bills)`).all() as { name: string }[]
          ).map((c) => c.name);
          const colList = cols.join(', ');
          const newSql = billsRow.sql
            .replace(
              /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?bills["'`]?/i,
              'CREATE TABLE bills_new',
            )
            .replace(/\bbill_number\s+TEXT\s+UNIQUE\s+NOT\s+NULL\b/i, 'bill_number TEXT NOT NULL');
          db.pragma('foreign_keys = OFF');
          try {
            db.exec(newSql);
            db.exec(`INSERT INTO bills_new (${colList}) SELECT ${colList} FROM bills`);
            db.exec(`DROP TABLE bills`);
            db.exec(`ALTER TABLE bills_new RENAME TO bills`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_bills_cafe_id ON bills(cafe_id)`);
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_cafe_bill_number ON bills(COALESCE(cafe_id, ''), bill_number)`,
        );

        // 7. Rebuild coupon_codes to replace global code UNIQUE with (cafe_id, code).
        const ccRow = db
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'coupon_codes'`)
          .get() as { sql?: string } | undefined;
        if (ccRow?.sql && /\bcode\s+TEXT\s+NOT\s+NULL\s+UNIQUE\s+COLLATE\s+NOCASE\b/i.test(ccRow.sql)) {
          const cols = (
            db.prepare(`PRAGMA table_info(coupon_codes)`).all() as { name: string }[]
          ).map((c) => c.name);
          const colList = cols.join(', ');
          const newSql = ccRow.sql
            .replace(
              /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?coupon_codes["'`]?/i,
              'CREATE TABLE coupon_codes_new',
            )
            .replace(
              /\bcode\s+TEXT\s+NOT\s+NULL\s+UNIQUE\s+COLLATE\s+NOCASE\b/i,
              'code TEXT NOT NULL COLLATE NOCASE',
            );
          db.pragma('foreign_keys = OFF');
          try {
            db.exec(newSql);
            db.exec(`INSERT INTO coupon_codes_new (${colList}) SELECT ${colList} FROM coupon_codes`);
            db.exec(`DROP TABLE coupon_codes`);
            db.exec(`ALTER TABLE coupon_codes_new RENAME TO coupon_codes`);
            db.exec(`CREATE INDEX IF NOT EXISTS idx_coupon_codes_cafe_id ON coupon_codes(cafe_id)`);
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
        db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_codes_cafe_code ON coupon_codes(COALESCE(cafe_id, ''), code COLLATE NOCASE)`,
        );
      },
    },
    {
      version: 174,
      name: 'add_owner_controlled_support_access',
      up: () => {
        const db = getDb();
        db.exec(`
          CREATE TABLE IF NOT EXISTS support_access_requests (
            id TEXT PRIMARY KEY,
            cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
            requested_by TEXT NOT NULL,
            reason TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'read_only' CHECK (scope IN ('read_only', 'full_support')),
            duration_minutes INTEGER NOT NULL DEFAULT 60,
            status TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
            reviewed_by TEXT,
            reviewed_at TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_support_requests_cafe
            ON support_access_requests(cafe_id, status, created_at DESC);

          CREATE TABLE IF NOT EXISTS support_access_grants (
            id TEXT PRIMARY KEY,
            request_id TEXT NOT NULL REFERENCES support_access_requests(id) ON DELETE CASCADE,
            cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
            admin_user_id TEXT NOT NULL,
            approved_by TEXT NOT NULL,
            reason TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'read_only' CHECK (scope IN ('read_only', 'full_support')),
            starts_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            revoked_by TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_support_grants_admin_cafe
            ON support_access_grants(admin_user_id, cafe_id, expires_at DESC);
        `);
      },
    },
    {
      version: 175,
      name: 'add_cafe_lifecycle_soft_delete_columns',
      up: () => {
        const db = getDb();
        addColumnIfMissing(db, 'cafes', 'deleted_at', 'TEXT');
        addColumnIfMissing(db, 'cafes', 'deleted_by', 'TEXT');
        addColumnIfMissing(db, 'cafes', 'deletion_reason', 'TEXT');
        db.exec(`CREATE INDEX IF NOT EXISTS idx_cafes_deleted_at ON cafes(deleted_at)`);
      },
    },
    {
      version: 176,
      name: 'add_saas_subscription_plans_and_billing',
      up: () => {
        const db = getDb();
        const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
        db.exec(`
          CREATE TABLE IF NOT EXISTS subscription_plans (
            id TEXT PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            description TEXT,
            monthly_price_inr INTEGER NOT NULL DEFAULT 0,
            annual_price_inr INTEGER NOT NULL DEFAULT 0,
            trial_days INTEGER NOT NULL DEFAULT 14,
            max_tables INTEGER NOT NULL DEFAULT 15,
            max_staff INTEGER NOT NULL DEFAULT 10,
            max_products INTEGER NOT NULL DEFAULT 150,
            features_json TEXT NOT NULL DEFAULT '{}',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS cafe_subscriptions (
            id TEXT PRIMARY KEY,
            cafe_id TEXT NOT NULL UNIQUE REFERENCES cafes(id) ON DELETE CASCADE,
            plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
            billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('trial', 'monthly', 'annual')),
            status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled', 'expired')),
            current_period_start TEXT NOT NULL,
            current_period_end TEXT NOT NULL,
            grace_until TEXT,
            cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
            cancelled_at TEXT,
            provider TEXT NOT NULL DEFAULT 'manual',
            provider_subscription_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_cafe_subscriptions_status ON cafe_subscriptions(status);

          CREATE TABLE IF NOT EXISTS subscription_invoices (
            id TEXT PRIMARY KEY,
            cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
            subscription_id TEXT NOT NULL REFERENCES cafe_subscriptions(id) ON DELETE CASCADE,
            plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
            amount_inr INTEGER NOT NULL,
            billing_cycle TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
            provider_event_id TEXT UNIQUE,
            paid_at TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_subscription_invoices_cafe_id ON subscription_invoices(cafe_id);
        `);

        const insertPlan = db.prepare(`
          INSERT OR IGNORE INTO subscription_plans
            (id, code, name, description, monthly_price_inr, annual_price_inr, trial_days,
             max_tables, max_staff, max_products, features_json, is_active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `);
        insertPlan.run(
          'plan-starter',
          'starter',
          'Starter',
          'For single-counter cafes getting started with QR menus.',
          999,
          9990,
          14,
          15,
          10,
          150,
          JSON.stringify({ qr_ordering: true, kds: true, analytics: true, custom_domain: false }),
          ts,
          ts,
        );
        insertPlan.run(
          'plan-pro',
          'pro',
          'Pro',
          'For growing cafes with full KDS, custom domain, and staff controls.',
          2499,
          24990,
          14,
          50,
          35,
          500,
          JSON.stringify({ qr_ordering: true, kds: true, analytics: true, custom_domain: true }),
          ts,
          ts,
        );
        insertPlan.run(
          'plan-enterprise',
          'enterprise',
          'Enterprise',
          'Unlimited tables, staff, and menu items.',
          4999,
          49990,
          14,
          -1,
          -1,
          -1,
          JSON.stringify({ qr_ordering: true, kds: true, analytics: true, custom_domain: true }),
          ts,
          ts,
        );

        // Grandfather existing cafes so upgrades never disrupt active POS operations.
        const cafes = db.prepare('SELECT id FROM cafes').all() as { id: string }[];
        const periodEnd = new Date(Date.now() + 365 * 86400 * 1000)
          .toISOString()
          .replace('T', ' ')
          .slice(0, 19);
        const insertSub = db.prepare(`
          INSERT OR IGNORE INTO cafe_subscriptions
            (id, cafe_id, plan_id, billing_cycle, status, current_period_start, current_period_end,
             grace_until, cancel_at_period_end, provider, created_at, updated_at)
          VALUES (?, ?, 'plan-enterprise', 'annual', 'active', ?, ?, NULL, 0, 'legacy_grandfathered', ?, ?)
        `);
        for (const c of cafes) {
          insertSub.run(`sub-${c.id}`, c.id, ts, periodEnd, ts, ts);
        }
      },
    },
    {
      version: 177,
      name: 'add_composite_tenant_performance_indexes',
      up: () => {
        const db = getDb();
        const safeIndex = (table: string, requiredCols: string[], sql: string) => {
          const exists = db
            .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
            .get(table);
          if (!exists) return;
          if (requiredCols.every((col) => columnExists(db, table, col))) {
            db.exec(sql);
          }
        };

        safeIndex(
          'orders',
          ['cafe_id', 'created_at', 'id'],
          'CREATE INDEX IF NOT EXISTS idx_orders_cafe_created ON orders(cafe_id, created_at DESC, id DESC)',
        );
        safeIndex(
          'orders',
          ['cafe_id', 'status', 'created_at'],
          'CREATE INDEX IF NOT EXISTS idx_orders_cafe_status_created ON orders(cafe_id, status, created_at DESC)',
        );
        safeIndex(
          'bills',
          ['cafe_id', 'created_at', 'id'],
          'CREATE INDEX IF NOT EXISTS idx_bills_cafe_created ON bills(cafe_id, created_at DESC, id DESC)',
        );
        safeIndex(
          'bills',
          ['cafe_id', 'order_id'],
          'CREATE INDEX IF NOT EXISTS idx_bills_cafe_order ON bills(cafe_id, order_id)',
        );
        safeIndex(
          'products',
          ['cafe_id', 'deleted_at', 'is_active', 'sort_order'],
          'CREATE INDEX IF NOT EXISTS idx_products_cafe_active ON products(cafe_id, deleted_at, is_active, sort_order)',
        );
        safeIndex(
          'categories',
          ['cafe_id', 'deleted_at', 'is_active', 'sort_order'],
          'CREATE INDEX IF NOT EXISTS idx_categories_cafe_active ON categories(cafe_id, deleted_at, is_active, sort_order)',
        );
        safeIndex(
          'customers',
          ['cafe_id', 'phone'],
          'CREATE INDEX IF NOT EXISTS idx_customers_cafe_phone ON customers(cafe_id, phone)',
        );
        safeIndex(
          'customers',
          ['cafe_id', 'created_at'],
          'CREATE INDEX IF NOT EXISTS idx_customers_cafe_created ON customers(cafe_id, created_at DESC)',
        );
        safeIndex(
          'expenses',
          ['cafe_id', 'created_at'],
          'CREATE INDEX IF NOT EXISTS idx_expenses_cafe_created ON expenses(cafe_id, created_at DESC)',
        );
        safeIndex(
          'audit_log',
          ['cafe_id', 'occurred_at', 'id'],
          'CREATE INDEX IF NOT EXISTS idx_audit_log_cafe_created ON audit_log(cafe_id, occurred_at DESC, id DESC)',
        );
        safeIndex(
          'channel_orders',
          ['cafe_id', 'status', 'received_at'],
          'CREATE INDEX IF NOT EXISTS idx_channel_orders_cafe_status_received ON channel_orders(cafe_id, status, received_at DESC)',
        );
      },
    },
    {
      version: 178,
      name: 'tenant_scope_settings_and_tax_overrides',
      up: () => {
        const db = getDb();
        const taxOverridesExists = db
          .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tax_overrides'`)
          .get();
        if (taxOverridesExists && !columnExists(db, 'tax_overrides', 'cafe_id')) {
          db.exec('ALTER TABLE tax_overrides ADD COLUMN cafe_id TEXT REFERENCES cafes(id) ON DELETE CASCADE');
        }
        if (taxOverridesExists) {
          db.exec('CREATE INDEX IF NOT EXISTS idx_tax_overrides_cafe_id ON tax_overrides(cafe_id)');
          db.prepare(
            `UPDATE tax_overrides
                SET cafe_id = 'default-cafe'
              WHERE cafe_id IS NULL
                AND EXISTS (SELECT 1 FROM cafes WHERE id = 'default-cafe')`,
          ).run();
        }
        const cafeSettingsExists = db
          .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cafe_settings'`)
          .get();
        if (cafeSettingsExists) {
          db.prepare(
            `INSERT OR IGNORE INTO cafe_settings (cafe_id, key, value, updated_at)
             SELECT 'default-cafe', key, value, updated_at
               FROM settings
              WHERE EXISTS (SELECT 1 FROM cafes WHERE id = 'default-cafe')
                AND key NOT IN (
                  'cloud_server_url', 'cloud_connected', 'cloud_registration_status',
                  'setup_completed', 'telemetry_scope'
                )`,
          ).run();
        }
      },
    },
  ];
}
