# BrewDesk Audit — Phase 1: Multi-Tenant Isolation & Authorization (Complete)

**Date:** 2026-12-31  
**Database Used:** Fresh isolated temporary SQLite DB (`C:\Users\Hp\AppData\Local\Temp\brewdesk-audit-p1-full-AvLZ0D\flo.db`) — **live `flo.db` was never opened or copied.**  
**Outbound Network Evidence:** `fetch('https://blue.flopos.com')` inside the sandboxed process failed with `TypeError: ENOTFOUND` (blocked at sandbox boundary), and `offline_mode='true'`, `cloud_sync_enabled='0'`, `cloud_reports_enabled='0'`, `cloud_command_polling_enabled='0'`, `cloud_services_disabled_by_user='true'`, `whatsapp_enabled='false'`, and `telemetry_enabled='false'` were also set on the temp DB.

---

## 1. Multi-Tenancy Verification & Coverage
- **Single-Instance Multi-Tenancy:** **YES (`VERIFIED` on SQLite; `NOT TESTED` on hosted PostgreSQL).** One Express instance serves multiple cafes via `AsyncLocalStorage` `TenantRequestContext` (`main/services/tenant-context.ts`), `guardTenantResource` (`main/routes/index.ts:194-209`), and `createCafe` (`main/services/super-admin.ts`).
- **Endpoint Coverage:** **`56` distinct endpoint calls tested in Phase 1 / `1,407` total route handlers** across `90` files in `main/routes/` (**`~4.0%` of total endpoints**; `11 / 15` `guardTenantResource` routers tested across `GET`, `LIST`, `PUT`, `DELETE`, plus settings/tax/orders/roles/super-admin).

---

## 2. BD-001 Runtime Reproduction (`VERIFIED`)
Cafe A modified global settings & tax overrides; Cafe B immediately read Cafe A's changes:
- `PUT /api/settings/charges` (`200`) by Cafe A → `GET /api/settings/charges` (`200`) by Cafe B returned `["Cafe A Service Fee"]`.
- `PUT /api/settings/taxes_enabled` (`{ value: 'false' }`, `200`) by Cafe A → `GET /api/settings/taxes_enabled` (`200`) by Cafe B returned `'false'`.
- `POST /api/tax-packs/overrides` (`entity_type: 'service_charge'`, `category_id: 'addon'`, `201`) by Cafe A → `GET /api/tax-packs/:packId` (`200`) by Cafe B returned `overrides.length = 1`.
- **Shared Tables / Keys:** `settings` (all keys via `getSettingValue`/`upsertSettings`), `country_packs`, `country_pack_versions`, `tax_categories`, `tax_rules`, `tax_overrides`, `tax_config_audit`.

---

## 3. Cross-Tenant IDOR & Integrity Matrix (`Cafe A` vs `Cafe B`)

| Resource | `GET /:id` (A) | `LIST` (B leaked in A?) | `PUT /:id` (A) | `DELETE /:id` (A) | Cafe B DB Unchanged? | Finding |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `categories` | `404` | `false` | `404` | `404` | `true` | Pass |
| `products` | `404` | `false` | `404` | `404` | `true` | Pass (`BD-005` SQL note) |
| `addon_groups` | `404` | **`true` (LEAK)** | `404` | `404` | `true` | **BD-007 (`P1`)** |
| `tables` | `404` | `false` | `404` | `404` | `true` | Pass |
| `customers` | `404` | `false` | `404` | `404` | `true` | Pass |
| `supplies` | `404` | `false` | `404` | `404` | `true` | Pass |
| `expenses` | `404` | `false` | `404` | `404` | `true` | Pass |
| `kitchen_stations` | `404` | **`true` (LEAK)** | `404` | `404` | `true` | **BD-008 (`P1`)** |
| `printers` | `404` | **`true` (LEAK)** | `404` | `404` | `true` | **BD-009 (`P1`)** |
| `orders` | `404` | `false` | `404` | `404` | `true` | Pass |
| `bills` | `404` | `false` | `404` | `404` | `true` | Pass |

- **Body-ID Tampering (`POST /api/orders` as Cafe A using Cafe B IDs):**
  - `items: [{ product_id: prodBId, quantity: 1 }]` → **`201 Created` (LEAK — BD-006 `P0`)**
  - `table_id: tblBId` → `400` (Blocked)
  - `customer_id: custBId` → `400` (Blocked)

---

## 4. Role × Endpoint Matrix (`VERIFIED` on Cafe A + Super Admin)

| Endpoint | `owner` | `manager` | `cashier` | `server` | `chef` | `super_admin` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /api/orders` | `200` | `200` | `200` | `200` | `403` | `403` |
| `GET /api/products` | `200` | `200` | `200` | `200` | `200` | `403` |
| `POST /api/products` | `201` | `201` | `403` | `403` | `403` | `403` |
| `GET /api/reports/summary` | `200` | `200` | `403` | `403` | `403` | `403` |
| `GET /api/expenses` | `200` | `200` | `403` | `403` | `403` | `403` |
| `GET /api/staff` | `200` | `200` | `403` | `403` | `403` | `403` |
| `GET /api/audit` | `200` | `200` | `403` | `403` | `403` | `403` |
| `GET /api/kds/orders` | `200` | `200` | `403` | `403` | `200` | `403` |
| `GET /api/super-admin/overview` | `403` | `403` | `403` | `403` | `403` | `200` |

---

## 5. Failed Script Runs Explanation (Audit Transparency)
No security assertions were weakened during Phase 1. All earlier script failures were harness setup issues:
1. Inline `tsx -e` exceeded Windows command-line length → moved harness to scratch file.
2. Scratch file outside `REPO_ROOT` could not resolve `bcryptjs`/`express`/`supertest` → required from `REPO_ROOT/node_modules/`.
3. `supplies` required `base_unit: 'l'`; `expenses` required `Idempotency-Key`, `amount_minor`, `incurred_on`, and an `expense_categories` row; `bills` creation endpoint is `POST /api/bills/generate` (not `POST /api/bills`).
4. Earlier `bUnchanged: false` on 5 resources was a response-envelope key mismatch in the harness; updated to verify Cafe B's SQLite rows directly (`bUnchanged: true` for all 11 resources).
5. Earlier `PUT /api/settings/receipt_footer` returned `403` because `receipt_footer` is not in the generic `settings.ts` key allowlist; switched to allowed keys `charges` and `taxes_enabled`, which reproduced **BD-001**.
