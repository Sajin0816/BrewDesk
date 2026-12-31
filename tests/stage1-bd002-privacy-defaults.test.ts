import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewdesk-bd002-'));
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
  const {
    initDatabase,
    closeDatabase,
    getSettingValue,
    isTelemetryEnabled,
    isDiagnosticsConsentEnabled,
    isDiagnosticsTransmissionEnabled,
  } = require('../main/db');

  try {
    initDatabase();

    assert.equal(getSettingValue('cloud_sync_enabled'), '0', 'cloud_sync_enabled must default to 0');
    assert.equal(getSettingValue('cloud_reports_enabled'), '0', 'cloud_reports_enabled must default to 0');
    assert.equal(
      getSettingValue('cloud_command_polling_enabled'),
      '0',
      'cloud_command_polling_enabled must default to 0',
    );
    assert.equal(
      getSettingValue('anonymous_data_consent'),
      'false',
      'anonymous_data_consent must default to false',
    );
    assert.equal(getSettingValue('telemetry_enabled'), 'false', 'telemetry_enabled must default to false');
    assert.equal(
      getSettingValue('diagnostics_consent'),
      'false',
      'diagnostics_consent must default to false',
    );
    assert.equal(isTelemetryEnabled(), false, 'isTelemetryEnabled() must be false by default');
    assert.equal(
      isDiagnosticsConsentEnabled(),
      false,
      'isDiagnosticsConsentEnabled() must be false by default',
    );
    assert.equal(
      isDiagnosticsTransmissionEnabled(),
      false,
      'isDiagnosticsTransmissionEnabled() must be false by default',
    );

    console.log('✅ stage1-bd002-privacy-defaults.test.ts: ALL CHECKS PASSED');
  } finally {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ stage1-bd002-privacy-defaults.test.ts FAILED:', err);
  process.exit(1);
});
