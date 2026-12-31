/**
 * Standalone Hosted Web Entrypoint — runs BrewDesk SaaS over HTTP/HTTPS
 * without any dependency on Electron.
 *
 * Environment variables:
 *   PORT                 HTTP listen port (default: 3001)
 *   TRUST_PROXY          Set to "true" or hop count behind Nginx/Cloudflare
 *   DATABASE_URL         PostgreSQL connection string (when using PostgreSQL)
 *   DB_ENGINE            "postgres" or "sqlite" (auto-detected from DATABASE_URL)
 *   PLATFORM_BASE_DOMAIN Base domain for <slug>.<domain> tenant routing
 *   BASE_URL             Public base URL fallback for /c/<slug>
 *   JWT_SECRET           Signing secret for session tokens (recommended in prod)
 *   FLO_USER_DATA_DIR    Writable directory for local/SQLite data & uploads
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let shimInstalled = false;

export function installHostedElectronShim(dataDir?: string): void {
  if (process.versions.electron || shimInstalled) return;
  shimInstalled = true;

  const resolvedDataDir =
    dataDir ||
    process.env.FLO_USER_DATA_DIR ||
    process.env.DATA_DIR ||
    path.join(process.cwd(), 'data');
  fs.mkdirSync(resolvedDataDir, { recursive: true });
  process.env.FLO_USER_DATA_DIR = resolvedDataDir;

  let pkgVersion = '3.22.12';
  try {
    const pkgPath = path.join(process.cwd(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      pkgVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || pkgVersion;
    }
  } catch {
    // fallback version
  }

  const fakeElectron = {
    app: {
      isPackaged: process.env.NODE_ENV === 'production',
      getPath: (name: string) => {
        if (name === 'userData') return resolvedDataDir;
        if (name === 'documents') return os.homedir();
        return os.tmpdir();
      },
      getVersion: () => pkgVersion,
      getName: () => 'BrewDesk',
      on: () => undefined,
      whenReady: () => Promise.resolve(),
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      isAsyncEncryptionAvailable: () => Promise.resolve(false),
      encryptString: (v: string) => Buffer.from(v, 'utf8'),
      decryptString: (b: Buffer) => b.toString('utf8'),
    },
    BrowserWindow: undefined,
    ipcMain: { handle: () => undefined, on: () => undefined },
    dialog: { showErrorBox: () => undefined },
    powerMonitor: { on: () => undefined },
    shell: { openExternal: async () => undefined },
  };

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Module = require('module');
  const originalLoad = Module._load;
  Module._load = function (request: string, _parent: unknown, _isMain: boolean) {
    if (request === 'electron') {
      return fakeElectron;
    }
    // eslint-disable-next-line prefer-rest-params
    return originalLoad.apply(this, arguments);
  };
}

export async function startHostedWebApp(opts?: { dataDir?: string }): Promise<{
  port: number;
  dbEngine: 'postgres' | 'sqlite';
}> {
  installHostedElectronShim(opts?.dataDir);

  // Lazy-require after shim is installed so no transitive `electron` import fails
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { initDatabase } = require('./db') as typeof import('./db');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { startServer } = require('./server') as typeof import('./server');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getServerPort } = require('./server-state') as typeof import('./server-state');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const {
    isPostgresConfigured,
    getPostgresPool,
    runPostgresMigrations,
  } = require('./db-postgres') as typeof import('./db-postgres');

  let dbEngine: 'postgres' | 'sqlite' = 'sqlite';
  if (isPostgresConfigured()) {
    getPostgresPool();
    await runPostgresMigrations();
    dbEngine = 'postgres';
    console.log('[WebEntry] PostgreSQL pool initialized and migrations applied');
  }

  // Initialize SQLite state for local compatibility/settings until all modules cut over
  initDatabase();
  await startServer();

  const port = getServerPort() || Number(process.env.PORT || 3001);
  console.log(`[WebEntry] BrewDesk hosted server listening on port ${port} (${dbEngine})`);
  return { port, dbEngine };
}

export async function stopHostedWebApp(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { stopServer } = require('./server') as typeof import('./server');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { closeDatabase } = require('./db') as typeof import('./db');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { closePostgresPool } = require('./db-postgres') as typeof import('./db-postgres');

  await stopServer().catch(() => {});
  await closePostgresPool().catch(() => {});
  try {
    closeDatabase();
  } catch {
    // ignore if already closed
  }
}

if (require.main === module) {
  startHostedWebApp().catch((err) => {
    console.error('[WebEntry] Fatal startup error:', err);
    process.exit(1);
  });

  const shutdown = () => {
    stopHostedWebApp()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
