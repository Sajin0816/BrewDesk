# BrewDesk — Multi-Tenant SaaS Technical & UI/UX Design

**Project Directory:** `C:\Users\Hp\Downloads\FloCafe-main`  
**Stack:** Electron + Node.js (`>=22.12`) + Express 5 + TypeScript + `better-sqlite3` (Local Electron) / PostgreSQL (Hosted SaaS) + `ws` + Next.js 16.5 / React 19 / Tailwind CSS v4.

---

## 1. Dual-Environment Deployment Architecture

- **Local Electron Desktop:** Uses `main/index.ts`, `better-sqlite3` (`flo.db`), local KDS (`:3002`), Server App (`:3003`), and ESC/POS printers, preserving offline-first operation.
- **Hosted Web SaaS (No Electron):** Standalone `web-entry.ts` boots Express + `ws` + Next.js static/SSR frontend over HTTPS behind a reverse proxy, connected to **PostgreSQL** with connection pooling and Row-Level Security (`app.current_cafe_id`).
- **Shared Core:** Route handlers, authorization, tax/order state machines, and `TenantRequestContext` (`AsyncLocalStorage`) share identical business rules across both engines.

---

## 2. Tenant Context & Authorization Boundary

- **Server-Side Resolution:** `requireAuth` (`main/server.ts`) resolves `{ userId, role, cafeId, isSuperAdmin }` strictly from verified DB records (`users.cafe_id`, `users.is_super_admin`, `cafes.status`).
- **Operational Guard:** `rejectSuperAdminOperationalAccess` (`main/services/tenant-context.ts`) blocks `isSuperAdmin === true` from cafe operational `/api/*` endpoints (`403`) unless an active `SupportAccessGrant` is verified (Phase 3).
- **IDOR Guard:** `guardTenantResource` (`main/services/tenant-context.ts`) verifies `row.cafe_id === ctx.cafeId` on `/:id` routes and returns generic `404 Resource not found` on mismatch or `NULL cafe_id`.

---

## 3. Tenant-Aware Auth, URLs & Per-Cafe Uniqueness

- **Production URLs:** `https://<slug>.<PLATFORM_BASE_DOMAIN>` (`admin.<PLATFORM_BASE_DOMAIN>` for Super Admin).
- **Local / LAN Fallback:** `/c/<slug>` and `/admin/login`.
- **Per-Cafe Email Uniqueness:** `users` enforces `UNIQUE (cafe_id, lower(trim(email))) WHERE is_super_admin = 0` and separate `UNIQUE (lower(trim(email))) WHERE is_super_admin = 1`.
- **Per-Cafe Numbering:** `orders` (`UNIQUE (COALESCE(cafe_id, ''), order_number)`), `bills` (`UNIQUE (COALESCE(cafe_id, ''), bill_number)`), `coupon_codes` (`UNIQUE (COALESCE(cafe_id, ''), code COLLATE NOCASE)`), `tables` (`UNIQUE (COALESCE(cafe_id, ''), number)`), and `table_qr_codes` counter (`UNIQUE (COALESCE(cafe_id, ''), kind) WHERE kind = 'counter'`).

---

## 4. Owner-Controlled Support Access (Phase 3)

- `support_access_requests` & `support_access_grants`: Super Admin submits reason + requested scope → Cafe Owner approves (with expiry) or rejects → time-limited grant allows scoped read/support access → owner can revoke immediately (invalidating active tokens/WebSockets) → all actions logged in `platform_audit_logs`.

---

## 5. File Storage, Realtime WebSockets, Exports & Backups (Phase 4)

- **Uploads & Images:** Stored under `uploads/<cafe_id>/`; `GET /api/products/:id/image` verifies `cafe_id` ownership or active QR/slug menu context.
- **WebSockets (`main/services/kds.ts`):** `KdsClient.cafeId` bound at handshake; broadcasts filtered to `client.cafeId === order.cafe_id`.
- **Exports & Backups:** Hosted mode restricts raw `/api/db` backup/restore (`403` for cafe owners) and serves `cafe_id`-scoped CSV/JSON exports.

---

## 6. Subscription & SaaS Billing (Phase 8)

- `subscription_plans` (trial days, monthly/annual price, limits: `max_staff`, `max_tables`, `max_products`, `max_branches`, `entitlements_json`).
- `cafe_subscriptions` (`cafe_id`, `plan_id`, `status`: `trialing | active | past_due | cancelled | expired`, `current_period_start`, `current_period_end`, `grace_until`, `provider`, `provider_subscription_id`).
- `subscription_invoices` / `webhook_events`: Verified server-side webhook signature validation before activating/renewing/upgrading plans; middleware enforces plan limits & feature entitlements on writes.

---

## 7. Cafe Owner Managed Tax & Billing Settings (Phase 10)

- **Shared Reference vs. Cafe-Owned Configuration:**
  - **Shared Country Reference Data:** `country_packs` and `country_pack_versions` (plus base country templates) remain shared country-level reference definitions rather than duplicating pack binaries per tenant.
  - **Cafe-Owned Configuration (Tenant-Scoped):** Each cafe independently manages its own `cafe_settings` (`taxes_enabled`, `tax_pricing_mode` inclusive/exclusive, `gst_mode`, `tax_registration_number`, `state_code`, `custom_charges`), `cafe_tax_rules` (CGST/SGST/IGST rates, custom tax names/rates, enable/disable toggles, unique `(cafe_id, code)` to prevent duplicate tax application), and product/category `tax_overrides` scoped strictly by `cafe_id`.
- **Backend-Authoritative Calculation Across All Flows:** POS, Server App, QR menu quote/checkout (`/api/public/menu/quote`, `/api/public/menu/orders`), and billing (`main/routes/bills.ts`, `main/routes/orders.ts`) resolve the active cafe's configuration via `requireTenantCafeId()` (or scanned QR/slug cafe context) and compute subtotal, discounts, taxes, service/billing charges, and final payable total server-side through `TaxEngine` and `charges`.
- **Historical Bill Immutability:** Finalized `bills` persist `tax_amount`, `tax_breakdown`, `tax_snapshot`, `charges_breakdown`, and `total` at bill time; subsequent changes to cafe tax or charge settings apply only to new bills/quotes and never mutate historical bills.
- **Auditability & Privacy Boundary:** All tax/charge configuration changes write to `tax_config_audit` with `cafe_id` and `actor_user_id`. Super Admin is denied (`403`) access to private cafe tax/billing configuration unless an active owner-approved support-access grant exists.
