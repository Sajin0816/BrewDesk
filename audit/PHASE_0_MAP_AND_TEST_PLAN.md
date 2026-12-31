# BrewDesk Audit — Phase 0: System Map, Environment Disclosure & Test Plan

**Date:** 2026-12-31  
**Workspace:** `C:\Users\Hp\Downloads\FloCafe-main`  
**Status:** Phase 0 Complete (`CODE-ONLY` + read-only DB inspection; no source code or DB records modified)

---

## 1. Rule 1 Disclosure — Connected Database & External Services

Before writing any test data, the following live connections were detected in the local workspace:

| Resource | Current State | Risk Assessment | Safe Test Strategy for Phases 1–4 |
| :--- | :--- | :--- | :--- |
| **Local SQLite (`flo.db`)** | Exists (`2,207,744` bytes); contains `default-cafe` (`name: 'feee'`, `status: 'active'`) | **Existing user/dev data** — must not be mutated or polluted with synthetic audit records | Run all Phase 1–4 tests against an **isolated temporary SQLite DB** (`FLO_USER_DATA_DIR=<tmp>`). |
| **CloudSync (`blue.flopos.com`)** | `cloud_sync_enabled=true`, `cloud_connected=true`, `cloud_reports_enabled=true`, `cloud_command_polling_enabled=true` in `flo.db` | **External service** — booting against `flo.db` would sync/poll `blue.flopos.com` | Disable cloud services (`offline_mode=true` / `cloud_services_disabled_by_user=true`) in the isolated test DB. |
| **Product Analytics (PostHog)** | `product_analytics_level` and `posthog_account_ref` set in `flo.db` | **External telemetry** | Disabled in isolated test environment. |
| **WhatsApp (`whatsapp_enabled`)** | `false` in `flo.db` | Not active | Keep disabled; never send real messages. |
| **Google Drive / Dropbox** | Not configured in `.env` (only `.env.example` present) | Not active | Do not connect. |
| **PostgreSQL (`DATABASE_URL`)** | Not set in workspace `.env` | Not connected | `CODE-ONLY` review for `main/db-postgres.ts` unless a local test Postgres URL is provided. |
| **Payments** | Online payment adapters exist (`main/routes/online-payments.ts`); manual/sandbox mode only | **Never run real payments** | Use synthetic/manual test transactions only (`do not test` real gateways). |

> **Rule 1 Gate:** Please confirm you approve running Phases 1–4 against a fresh **isolated temporary test SQLite database** (with external sync/telemetry/SMS/email disabled) on local test ports.

---

## 2. Technology Stack (`CODE-ONLY` / `VERIFIED` via package manifests & builds)

- **Desktop Shell:** Electron (`main/index.ts`, `electron-builder` v26.18.0) — `CODE-ONLY`
- **Backend API & Realtime:** Node.js `>=22`, TypeScript, Express 5 (`main/server.ts`, `main/web-entry.ts`), `ws` WebSockets (`main/services/kds.ts`) — `VERIFIED` (compiled & tested in `test:brewdesk-suite`)
- **Database Engines:**
  - Local: SQLite via `better-sqlite3` (`main/db.ts`, `WAL` mode, schema `v177`, migrations in `main/db-brewdesk-migrations.ts`) — `VERIFIED`
  - Cloud DDL: PostgreSQL via `pg` `Pool` + RLS (`main/db-postgres.ts`) — `CODE-ONLY` (routes still execute synchronous `better-sqlite3`)
- **Frontend:** Next.js 16.5.0, React 19, Tailwind CSS v4, shadcn/ui + Radix UI, Zustand, `use-intl`, `lucide-react` — `VERIFIED` (`build:frontend` + `oxlint` pass)
- **Auth & Security:** `jsonwebtoken`, `bcryptjs`, `cors`, `express-rate-limit`, `AsyncLocalStorage` (`main/services/tenant-context.ts`) — `VERIFIED` (auth & isolation tests pass)
- **Financial & Printing:** `decimal.js` (`main/services/tax-engine.ts`), ESC/POS thermal & document printers (`main/printers/`) — `CODE-ONLY`

---

## 3. Application Routes Map (`CODE-ONLY`)

### Frontend App Router (`frontend/src/app/`)
- **Auth & Setup:** `/auth/login`, `/auth/register`, `/auth/recover`, `/admin/login`, `/setup`, `/trust`
- **Public / Standalone:** `/menu` (Customer QR Menu), `/kds-standalone`, `/server-standalone`, `/customer-display`
- **Protected `(dashboard)/`:** `/dashboard`, `/dashboard/product-sales`, `/pos`, `/orders`, `/order-history-demo`, `/channel-orders`, `/drive-through`, `/products`, `/addon-groups`, `/inventory`, `/expenses`, `/tables`, `/qr-codes`, `/cafe-branding`, `/customers`, `/staff`, `/staff-comparison`, `/my-reports`, `/variance-review`, `/audit`, `/settings`, `/whatsapp`, `/support`, `/print-test`, `/agent-requests`, `/super-admin`

### Backend Express API (`main/routes/index.ts`)
- **Health & Auth:** `/api/health`, `/api/auth/*`, `/api/auth/super-admin/*`, `/api/auth/kds-status`
- **Public QR & Gateway:** `/api/public/menu/*`, `/api/gateway/*`, `/api/connect/*`
- **Tenant-Guarded (`guardTenantResource` on `/:id`):** `/api/categories`, `/api/products`, `/api/addon-groups`, `/api/tables`, `/api/table-qr`, `/api/orders`, `/api/bills`, `/api/customers`, `/api/expenses`, `/api/supplies`, `/api/coupons`, `/api/recipes`, `/api/kitchen-stations`, `/api/printers`, `/api/staff`, `/api/users`
- **Operations & Reporting:** `/api/order-items`, `/api/kitchen`, `/api/kds`, `/api/refunds`, `/api/cash-sessions`, `/api/cash-closures`, `/api/cash-variances`, `/api/inventory`, `/api/drive-through`, `/api/reports/*`, `/api/my-reports`, `/api/staff-reports`, `/api/settings/*`, `/api/tax-packs`, `/api/tax/preview`, `/api/tax/categories`, `/api/payment-methods`, `/api/cafe/*`, `/api/subscriptions/*`, `/api/super-admin/*`, `/api/db` (blocked in hosted multi-tenant mode)

---

## 4. Roles & Permissions (`CODE-ONLY` from `shared/role-permissions.ts` & `AuthGuard.tsx`)

| Role | Scope | Default Landing Route | Key Access |
| :--- | :--- | :--- | :--- |
| **Super Admin** (`is_super_admin = 1`, `cafe_id IS NULL`) | Platform-wide | `/super-admin` | Cafe lifecycle, plans, onboarding, support-access requests; **blocked (`403`)** from cafe operational data without owner-approved grant |
| **Owner** (`owner`) | Single Cafe (`cafe_id`) | `/dashboard` | Full cafe management, branding, staff/RBAC, reports, billing, support-access approvals |
| **Manager** (`manager`) | Single Cafe (`cafe_id`) | `/pos` | Operational management, POS, orders, inventory, staff ops (restricted from owner-only settings) |
| **Cashier** (`cashier`) | Single Cafe (`cafe_id`) | `/pos` | POS checkout, bills, refunds (per policy), cash sessions |
| **Server** (`server`) | Single Cafe (`cafe_id`) | `/server-standalone` | Table selection, ticket creation, KDS send |
| **Chef** (`chef`) | Single Cafe (`cafe_id`) | `/kds` | KDS kitchen queue & item/order preparation status |
| **Customer** (Unauthenticated QR) | Scanned Cafe/Table | `/menu` | Public menu browse, cart, quote, order placement & live order tracker |

---

## 5. High-Level Feature Status Matrix (Initial Phase 0 Baseline)

| Area | Status | Notes |
| :--- | :--- | :--- |
| Multi-tenant isolation (`cafe_id`, IDOR guard, Super Admin boundary) | `VERIFIED` (backend suites) / `NOT TESTED` (full browser cross-cafe) | Verified in automated suites; Phase 1 will verify live HTTP + UI across Cafe A/B/C |
| Owner & Staff Login + Role Redirects | `VERIFIED` (`step4-owner-staff-login`) | Live browser verification scheduled in Phases 2–3 |
| Customer QR Menu & Ordering | `CODE-ONLY` (for full 5-viewport audit) | Scheduled for Phase 4 (`360, 390, 768, 1366, 1920` px) |
| POS, Orders, KDS, Inventory, Reports, Subscriptions | `CODE-ONLY` | Scheduled for Phase 3 |
| Tenant-scoped `settings` & Owner-managed Tax/GST (`Phase 10`) | `NOT IMPLEMENTED` | Global `settings` & unscoped `tax_*` flagged for `BUG_REGISTER.md` in Phase 1/3 |
| Async PostgreSQL runtime query adapter | `NOT IMPLEMENTED` | `web-entry.ts` still boots SQLite alongside `pg.Pool` |
| Multi-branch, HR attendance/payroll, Suppliers/PO/Waste | `NOT IMPLEMENTED` | Confirmed absent in `main/routes/` |

---

## 6. Phased Audit Test Plan (Phases 1–6)

- **Phase 1 — Multi-Tenant Isolation & Authorization:** Create synthetic `Cafe A`, `Cafe B`, `Cafe C` in isolated test DB; test cross-tenant `GET/POST/PUT/DELETE` IDORs, `cafe_id` tampering, file/image access, WebSocket room isolation, and Super Admin `403` + support-access grant/revoke.
- **Phase 2 — Authentication, API & Business Logic Security:** Test login/PIN/password reset, JWT validation, RBAC enforcement, input validation, upload security, CORS/headers, and rate limiting (**capped at ≤20 attempts**).
- **Phase 3 — Cafe Owner Workflows:** Test onboarding/profile, branding, menu/products/pagination, POS order/bill/discount/refund, inventory deduction, staff CRUD, reports accuracy, and subscription limits.
- **Phase 4 — Customer Journey & Responsive Mobile:** Test `/menu` QR scan flow end-to-end (browse → customize → cart → promo → checkout → order tracker) with screenshots at **`360px`, `390px`, `768px`, `1366px`, `1920px`** in `/audit/screenshots/`.
- **Phase 5 — Code, Database & Performance Review:** Deep review of N+1s, Postgres/SQLite parity, error handling, and Stage 1–2 benchmarks.
- **Phase 6 — Cross-Perspective Summary & Scores:** Synthesize `BUG_REGISTER.md` (`P0`–`P3`) and score **only `VERIFIED` coverage** with exact verified percentage per area.
