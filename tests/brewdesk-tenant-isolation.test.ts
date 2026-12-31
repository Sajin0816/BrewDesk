import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_BRANDING, DEFAULT_CAFE_BRANDING, normalizeCafeBranding } from '../shared/branding';
import {
  getTenantContext,
  requireTenantCafeId,
  runWithTenantContext,
} from '../main/services/tenant-context';

async function run(): Promise<void> {
  // 1. BrewDesk platform branding & one-time ₹15,000 fee invariant
  assert.equal(APP_BRANDING.appName, 'BrewDesk');
  assert.equal(APP_BRANDING.tagline, 'Less Managing, More Brewing.');
  assert.equal(APP_BRANDING.onboardingFeeInr, 15000);

  // 2. White-label cafe branding normalization
  const custom = normalizeCafeBranding({
    primary_color: '#6F4E37',
    secondary_color: '#3E2723',
    accent_color: 'invalid-color',
    show_powered_by_brewdesk: true,
  });
  assert.equal(custom.primary_color, '#6F4E37');
  assert.equal(custom.secondary_color, '#3E2723');
  assert.equal(custom.accent_color, DEFAULT_CAFE_BRANDING.accent_color);
  assert.equal(custom.show_powered_by_brewdesk, true);

  // 3. Server-side tenant context isolation across concurrent async execution
  assert.equal(getTenantContext(), null);
  assert.throws(() => requireTenantCafeId(), { statusCode: 403 });

  const [cafeA, cafeB] = await Promise.all([
    runWithTenantContext(
      { userId: 'u-a', role: 'owner', cafeId: 'cafe-a', isSuperAdmin: false },
      async () => {
        await new Promise((r) => setTimeout(r, 15));
        return requireTenantCafeId();
      },
    ),
    runWithTenantContext(
      { userId: 'u-b', role: 'owner', cafeId: 'cafe-b', isSuperAdmin: false },
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        return requireTenantCafeId();
      },
    ),
  ]);
  assert.equal(cafeA, 'cafe-a');
  assert.equal(cafeB, 'cafe-b');

  // 4. Static export path check for /menu/{cafe-slug} and /menu/{cafe-slug}/table/{id}
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-static-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'menu'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'index.html'), 'root');
    fs.writeFileSync(path.join(tmpDir, 'menu', 'index.html'), 'menu');

    const { resolveStaticPage } = await import('../main/server');
    assert.equal(
      resolveStaticPage(tmpDir, '/menu/the-daily-grind'),
      path.join(tmpDir, 'menu', 'index.html'),
    );
    assert.equal(
      resolveStaticPage(tmpDir, '/menu/the-daily-grind/table/Table-01'),
      path.join(tmpDir, 'menu', 'index.html'),
    );
    assert.equal(
      resolveStaticPage(tmpDir, '/menu/../../etc/passwd'),
      path.join(tmpDir, 'index.html'),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('brewdesk-tenant-isolation.test.ts: PASS');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
