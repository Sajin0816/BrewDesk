import type Database from 'better-sqlite3';
import { getTenantContext } from './tenant-context';

export const GLOBAL_INSTALL_SETTING_KEYS = new Set([
  'cloud_server_url',
  'cloud_connected',
  'cloud_registration_status',
  'setup_completed',
  'telemetry_scope',
  'anonymous_data_consent',
  'telemetry_enabled',
  'diagnostics_consent',
  'diagnostics_transmission_enabled',
]);

export function readTenantSettingValue(db: Database.Database, key: string): string | null {
  const cafeId = getTenantContext()?.cafeId ?? null;
  if (cafeId && !GLOBAL_INSTALL_SETTING_KEYS.has(key)) {
    try {
      const cafeRow = db
        .prepare('SELECT value FROM cafe_settings WHERE cafe_id = ? AND key = ?')
        .get(cafeId, key) as { value: string | null } | undefined;
      if (cafeRow !== undefined) return cafeRow.value ?? null;
    } catch {
      // Fall through during pre-migration initialization.
    }
  }
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string | null }
    | undefined;
  return row?.value ?? null;
}

export function readTenantSettingRecord(
  db: Database.Database,
  key: string,
): { key: string; value: string; updated_at: string | null } | undefined {
  const cafeId = getTenantContext()?.cafeId ?? null;
  if (cafeId && !GLOBAL_INSTALL_SETTING_KEYS.has(key)) {
    try {
      const cafeRow = db
        .prepare('SELECT key, value, updated_at FROM cafe_settings WHERE cafe_id = ? AND key = ?')
        .get(cafeId, key) as { key: string; value: string; updated_at: string | null } | undefined;
      if (cafeRow) return cafeRow;
    } catch {
      // Fall through during pre-migration initialization.
    }
  }
  return db.prepare('SELECT key, value, updated_at FROM settings WHERE key = ?').get(key) as
    | { key: string; value: string; updated_at: string | null }
    | undefined;
}

export function readAllTenantSettingsMap(db: Database.Database): Record<string, string> {
  const out: Record<string, string> = {};
  const globalRows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  for (const row of globalRows) out[row.key] = row.value;

  const cafeId = getTenantContext()?.cafeId ?? null;
  if (cafeId) {
    try {
      const cafeRows = db
        .prepare('SELECT key, value FROM cafe_settings WHERE cafe_id = ?')
        .all(cafeId) as Array<{ key: string; value: string }>;
      for (const row of cafeRows) {
        if (!GLOBAL_INSTALL_SETTING_KEYS.has(row.key)) out[row.key] = row.value;
      }
    } catch {
      // Fall through during pre-migration initialization.
    }
  }
  return out;
}

export function writeTenantSettings(
  db: Database.Database,
  entries: Record<string, string | undefined | null>,
  timestamp: string,
): void {
  const cafeId = getTenantContext()?.cafeId ?? null;
  const globalStmt = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  const cafeStmt = cafeId
    ? db.prepare(`
        INSERT INTO cafe_settings (cafe_id, key, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(cafe_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
    : null;
  for (const [key, val] of Object.entries(entries)) {
    if (val === undefined) continue;
    const strVal = val ?? '';
    if (cafeStmt && cafeId && !GLOBAL_INSTALL_SETTING_KEYS.has(key)) {
      cafeStmt.run(cafeId, key, strVal, timestamp);
    } else {
      globalStmt.run(key, strVal, timestamp);
    }
  }
}
