'use strict';

/**
 * Fast development runner for BrewDesk.
 * - Avoids full `next build` and full `dist/` wipe on every dev startup.
 * - Runs incremental `tsc` only when `dist/main/index.js` is missing or stale.
 * - Starts `next dev` (HMR) on :3000 and launches Electron or standalone backend.
 */
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
const frontendDir = path.join(rootDir, 'frontend');
const distEntry = path.join(rootDir, 'dist', 'main', 'index.js');
const mode = process.argv.includes('--mode=web') ? 'web' : 'desktop';
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const useShell = process.platform === 'win32';

function newestMtimeMs(dir) {
  let latest = 0;
  if (!fs.existsSync(dir)) return latest;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = newestMtimeMs(full);
      if (sub > latest) latest = sub;
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.json')) {
      const stat = fs.statSync(full);
      if (stat.mtimeMs > latest) latest = stat.mtimeMs;
    }
  }
  return latest;
}

function ensureBackendCompiled() {
  const distMtime = fs.existsSync(distEntry) ? fs.statSync(distEntry).mtimeMs : 0;
  const srcMtime = Math.max(
    newestMtimeMs(path.join(rootDir, 'main')),
    newestMtimeMs(path.join(rootDir, 'shared')),
  );

  if (distMtime > 0 && srcMtime <= distMtime) {
    console.log('[dev] Backend dist/ is up to date — skipping tsc.');
    return;
  }

  console.log('[dev] Compiling backend incrementally...');
  const tscResult = spawnSync(npxCmd, ['tsc', '--incremental'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: useShell,
  });
  if (tscResult.status !== 0) {
    process.exit(tscResult.status ?? 1);
  }
  const assetsResult = spawnSync(process.execPath, [path.join(__dirname, 'copy-runtime-assets.cjs')], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  if (assetsResult.status !== 0) {
    process.exit(assetsResult.status ?? 1);
  }
}

function waitForPort(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      const socket = net.createConnection({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error(`Timed out waiting for port ${port}`));
          return;
        }
        setTimeout(probe, 150);
      });
    };
    probe();
  });
}

function prewarmRoute(routePath) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:3000${routePath}`, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', resolve);
    req.setTimeout(15000, () => {
      req.destroy();
      resolve();
    });
  });
}

async function main() {
  const startMs = Date.now();
  console.log(`[dev] Starting BrewDesk in ${mode} mode...`);

  // Clean only BrewDesk ports.
  spawnSync(process.execPath, [path.join(rootDir, 'kill-ports.js'), '3000', '3001', '3002', '3003'], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  ensureBackendCompiled();

  const nextDev = spawn(npmCmd, ['run', 'dev'], {
    cwd: frontendDir,
    stdio: 'inherit',
    shell: useShell,
  });

  const children = [nextDev];
  const shutdown = () => {
    for (const child of children) {
      if (!child.killed) child.kill();
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await waitForPort(3000);
  console.log(`[dev] Next.js dev server listening on http://localhost:3000 (${Date.now() - startMs}ms)`);
  // Pre-warm initial routes so Electron's 10s renderer readiness window never waits on cold Turbopack compilation.
  await Promise.all([prewarmRoute('/'), prewarmRoute('/auth/login')]);

  if (mode === 'web') {
    const backend = spawn(process.execPath, [path.join(rootDir, 'dev-server.js')], {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, BREWDESK_DEV_FRONTEND_URL: 'http://127.0.0.1:3000' },
    });
    children.push(backend);
    backend.on('exit', (code) => {
      nextDev.kill();
      process.exit(code ?? 0);
    });
  } else {
    const electronBin = path.join(
      rootDir,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'electron.cmd' : 'electron',
    );
    const electronEnv = { ...process.env, BREWDESK_DEV_FRONTEND_URL: 'http://127.0.0.1:3000' };
    delete electronEnv.ELECTRON_RUN_AS_NODE;
    const electron = spawn(electronBin, ['.'], {
      cwd: rootDir,
      stdio: 'inherit',
      shell: useShell,
      env: electronEnv,
    });
    children.push(electron);
    electron.on('exit', (code) => {
      nextDev.kill();
      process.exit(code ?? 0);
    });
  }
}

main().catch((err) => {
  console.error('[dev] Startup failed:', err);
  process.exit(1);
});
