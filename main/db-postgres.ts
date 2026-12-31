import { Pool, type PoolClient, type PoolConfig } from 'pg';

export const POSTGRES_TENANT_TABLES = [
  'users',
  'categories',
  'products',
  'addon_groups',
  'tables',
  'table_qr_codes',
  'orders',
  'order_items',
  'bills',
  'refunds',
  'expenses',
  'supplies',
  'recipes',
  'customers',
  'coupons',
  'channel_orders',
  'table_assists',
  'cash_sessions',
  'cash_closures',
  'settings',
  'audit_log',
  'support_access_requests',
  'support_access_grants',
] as const;

let _pool: Pool | null = null;

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim()) || process.env.DB_ENGINE === 'postgres';
}

export function buildPoolConfig(connectionString?: string): PoolConfig {
  const url = (connectionString ?? process.env.DATABASE_URL ?? '').trim();
  if (!url) {
    throw new Error('DATABASE_URL is required for PostgreSQL mode');
  }
  const useSsl =
    process.env.PGSSLMODE === 'require' ||
    url.includes('sslmode=require') ||
    (process.env.NODE_ENV === 'production' && !url.includes('localhost') && !url.includes('127.0.0.1'));

  return {
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX || 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' } } : {}),
  };
}

export function getPostgresPool(connectionString?: string): Pool {
  if (_pool) return _pool;
  _pool = new Pool(buildPoolConfig(connectionString));
  return _pool;
}

export async function closePostgresPool(): Promise<void> {
  if (_pool) {
    const closing = _pool;
    _pool = null;
    await closing.end();
  }
}

export async function checkPostgresHealth(pool?: Pool): Promise<{
  ok: boolean;
  latencyMs?: number;
  error?: string;
}> {
  const target = pool ?? _pool;
  if (!target) return { ok: false, error: 'PostgreSQL pool not initialized' };
  const started = Date.now();
  try {
    await target.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'PostgreSQL health check failed',
    };
  }
}

/**
 * Execute work inside a PostgreSQL transaction with session-local RLS tenant variables.
 */
export async function withPgTenantTransaction<T>(
  cafeId: string | null,
  isSuperAdmin: boolean,
  fn: (client: PoolClient) => Promise<T>,
  pool?: Pool,
): Promise<T> {
  const target = pool ?? getPostgresPool();
  const client = await target.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_cafe_id', $1, true)`, [cafeId ?? '']);
    await client.query(`SELECT set_config('app.is_super_admin', $1, true)`, [
      isSuperAdmin ? 'true' : 'false',
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Idempotent PostgreSQL multi-tenant DDL + Row-Level Security (RLS) policy statements.
 */
export function getPostgresSchemaDDL(): string[] {
  const ddl: string[] = [
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE TABLE IF NOT EXISTS cafes (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      owner_name TEXT,
      owner_email TEXT,
      owner_phone TEXT,
      address TEXT,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','inactive')),
      onboarding_status TEXT NOT NULL DEFAULT 'completed',
      onboarding_fee_inr INTEGER NOT NULL DEFAULT 15000,
      branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      deleted_at TIMESTAMPTZ,
      deleted_by TEXT,
      deletion_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE INDEX IF NOT EXISTS idx_cafes_deleted_at ON cafes (deleted_at);`,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      cafe_id TEXT REFERENCES cafes(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      password TEXT NOT NULL,
      pin_hash TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
      tokens_valid_after TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_super_admin_no_cafe CHECK (
        (is_super_admin = TRUE AND cafe_id IS NULL) OR (is_super_admin = FALSE)
      )
    );`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cafe_email_unique
      ON users (cafe_id, lower(trim(email)))
      WHERE is_super_admin = FALSE AND cafe_id IS NOT NULL;`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_super_admin_email_unique
      ON users (lower(trim(email)))
      WHERE is_super_admin = TRUE;`,
    `CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      parent_id TEXT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      deleted_at TIMESTAMPTZ
    );`,
    `CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      category_id TEXT REFERENCES categories(id),
      name TEXT NOT NULL,
      description TEXT,
      price NUMERIC(12,2) NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      deleted_at TIMESTAMPTZ
    );`,
    `CREATE TABLE IF NOT EXISTS tables (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      number TEXT NOT NULL,
      floor TEXT,
      capacity INTEGER NOT NULL DEFAULT 4,
      is_active BOOLEAN NOT NULL DEFAULT TRUE
    );`,
    `CREATE TABLE IF NOT EXISTS table_qr_codes (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('table','counter')),
      table_id TEXT REFERENCES tables(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      rotated_at TIMESTAMPTZ
    );`,
    `CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      table_id TEXT REFERENCES tables(id),
      user_id TEXT REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      total NUMERIC(12,2) NOT NULL DEFAULT 0,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_cafe_order_number
      ON orders (cafe_id, order_number);`,
    `CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      order_id TEXT REFERENCES orders(id),
      bill_number TEXT NOT NULL,
      total NUMERIC(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_cafe_bill_number
      ON bills (cafe_id, bill_number);`,
    `CREATE INDEX IF NOT EXISTS idx_orders_cafe_created
      ON orders (cafe_id, created_at DESC, id DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_orders_cafe_status_created
      ON orders (cafe_id, status, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_bills_cafe_created
      ON bills (cafe_id, created_at DESC, id DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_bills_cafe_order
      ON bills (cafe_id, order_id);`,
    `CREATE INDEX IF NOT EXISTS idx_products_cafe_active
      ON products (cafe_id, deleted_at, is_active, sort_order);`,
    `CREATE INDEX IF NOT EXISTS idx_categories_cafe_active
      ON categories (cafe_id, deleted_at, is_active, sort_order);`,
    `CREATE TABLE IF NOT EXISTS channel_orders (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      order_id TEXT REFERENCES orders(id),
      display_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_review',
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decided_at TIMESTAMPTZ
    );`,
    `CREATE INDEX IF NOT EXISTS idx_channel_orders_cafe_status_received
      ON channel_orders (cafe_id, status, received_at DESC);`,
    `CREATE TABLE IF NOT EXISTS support_access_requests (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      requested_by TEXT NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('read_only','full_support')),
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','expired')),
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE TABLE IF NOT EXISTS support_access_grants (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES support_access_requests(id) ON DELETE CASCADE,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      granted_to TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT NOT NULL REFERENCES users(id),
      scope TEXT NOT NULL CHECK (scope IN ('read_only','full_support')),
      starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ
    );`,
    `CREATE TABLE IF NOT EXISTS platform_audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_cafe_id TEXT,
      details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE TABLE IF NOT EXISTS subscription_plans (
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
      features_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE TABLE IF NOT EXISTS cafe_subscriptions (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL UNIQUE REFERENCES cafes(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('trial','monthly','annual')),
      status TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','cancelled','expired')),
      current_period_start TIMESTAMPTZ NOT NULL,
      current_period_end TIMESTAMPTZ NOT NULL,
      grace_until TIMESTAMPTZ,
      cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
      cancelled_at TIMESTAMPTZ,
      provider TEXT NOT NULL DEFAULT 'manual',
      provider_subscription_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
    `CREATE TABLE IF NOT EXISTS subscription_invoices (
      id TEXT PRIMARY KEY,
      cafe_id TEXT NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
      subscription_id TEXT NOT NULL REFERENCES cafe_subscriptions(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      amount_inr INTEGER NOT NULL,
      billing_cycle TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','paid','failed','refunded')),
      provider_event_id TEXT UNIQUE,
      paid_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
  ];

  // Enable Row-Level Security on core tenant-owned tables
  const rlsTables = [
    'users',
    'categories',
    'products',
    'tables',
    'table_qr_codes',
    'orders',
    'bills',
    'channel_orders',
    'support_access_requests',
    'support_access_grants',
    'cafe_subscriptions',
    'subscription_invoices',
  ];
  for (const tbl of rlsTables) {
    ddl.push(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;`);
    ddl.push(`DROP POLICY IF EXISTS tenant_isolation_${tbl} ON ${tbl};`);
    ddl.push(
      `CREATE POLICY tenant_isolation_${tbl} ON ${tbl}
        USING (
          cafe_id = NULLIF(current_setting('app.current_cafe_id', true), '')
          OR (current_setting('app.is_super_admin', true) = 'true' AND '${tbl}' = 'users' AND is_super_admin = TRUE)
        )
        WITH CHECK (
          cafe_id = NULLIF(current_setting('app.current_cafe_id', true), '')
        );`,
    );
  }

  return ddl;
}

export async function runPostgresMigrations(pool?: Pool): Promise<{ applied: number }> {
  const target = pool ?? getPostgresPool();
  const client = await target.connect();
  try {
    await client.query('BEGIN');
    const statements = getPostgresSchemaDDL();
    for (const stmt of statements) {
      await client.query(stmt);
    }
    await client.query(
      `INSERT INTO schema_migrations (version, name)
       VALUES (1, 'initial_multi_tenant_rls_schema')
       ON CONFLICT (version) DO NOTHING`,
    );
    await client.query('COMMIT');
    return { applied: statements.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
