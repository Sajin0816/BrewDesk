# BrewDesk — Multi-Tenant Cafe Management SaaS Implementation Plan

**Project Directory:** `C:\Users\Hp\Downloads\FloCafe-main`  
**Product:** BrewDesk (`flo-desktop` v3.22.12 — Electron + Express 5 + `better-sqlite3` (local) / PostgreSQL (hosted SaaS) + `ws` + Next.js 16.5 / React 19 / Tailwind CSS v4)  

---

## Approved Architecture Decisions

1. **Legacy `cafe_id IS NULL` Records:** Verified in `flo.db` (`default-cafe`, `'feee'`); `v173` backfilled legacy `orders`/`bills` to `default-cafe` (while preserving append-only `audit_log`).
2. **Production Database:** **PostgreSQL** for hosted multi-tenant SaaS, with Row-Level Security (RLS) as defense in depth.
3. **Local Electron Database:** **SQLite (`better-sqlite3`)** preserved for offline-first Electron desktop installations.
4. **Production Cafe URLs:** Independent subdomains (`https://<slug>.<PLATFORM_BASE_DOMAIN>`).
5. **Local / LAN URLs:** `/c/<slug>` path-based fallback (`http://localhost:3000/c/<slug>` and `http://<LAN_IP>:3000/c/<slug>`).
6. **Email Uniqueness:** Scoped per cafe as `(cafe_id, normalized_email)` for `is_super_admin = 0`; Super Admin identity remains separate (`is_super_admin = 1`, `cafe_id IS NULL`).
7. **Order & Bill Numbering:** Scoped per cafe as `(cafe_id, order_number)` and `(cafe_id, bill_number)`.
8. **Production Domain:** Environment-configurable (`PLATFORM_BASE_DOMAIN` / `BASE_URL`); never hardcoded.
9. **SaaS Monetization:** Subscription plans (free trial, monthly, annual, renewals, upgrades/downgrades, cancellation, grace periods, plan limits, feature entitlements, configurable webhook-verified payment provider) alongside existing one-time onboarding records.

---

## Project Progress Tracker & Implementation Phases

| Phase | Title | Depends On | Status | Key Deliverables |
|---|---|---|---|---|
| **Phase 0** | Audit, Architecture Decisions, `PLAN.md` & `DESIGN.md` | None | `COMPLETED` | Architecture decisions & live `flo.db` inspection |
| **Phase 1** | Database Ownership, Schema Migration (`v173`) & Critical Tenant Isolation | Phase 0 | `COMPLETED` | `v173` migration, `guardTenantResource` (15 tables), `rejectSuperAdminOperationalAccess`, per-cafe email/order/bill/QR uniqueness, `phase1-tenant-isolation.test.ts` |
| **Phase 2** | Super Admin Security & Privacy Boundaries | Phase 1 | `COMPLETED` | Separate Super Admin auth/session (`is_super_admin = 1 => cafe_id IS NULL`), strip operational counts/data from `getCafeDetail`, enforce Super Admin UI/route boundary |
| **Phase 3** | Cafe-Owner-Controlled Support Access | Phases 1, 2 | `COMPLETED` | `support_access_requests` & `support_access_grants` (request → owner approve/reject → time-limited expiry → immediate revoke + `platform_audit_logs`) |
| **Phase 4** | Complete Tenant Resource Isolation (Files, WebSockets, Exports, Backups) | Phase 1 | `COMPLETED` | `uploads/<cafe_id>/`, `KdsClient.cafeId` WS room filtering, pairing tokens, cafe-scoped exports, hosted `/api/db` isolation |
| **Phase 5** | Cafe Lifecycle Management | Phases 1, 2 | `COMPLETED` | `v175` soft-delete (`deleted_at`), activate, deactivate, suspend, reactivate, restore, slug+password permanent deletion |
| **Phase 6** | Independent Cafe Login, Subdomains, Branding & QR Routing | Phases 1, 4, 5 | `COMPLETED` | `PLATFORM_BASE_DOMAIN` host routing + `/c/<slug>` fallback, tenant-branded login, per-cafe themes/logos, QR routing, live order tracker |
| **Phase 7** | PostgreSQL Production Architecture & Hosted Deployment | Phases 1–6 | `COMPLETED` | Standalone `web-entry.ts` (no Electron), PostgreSQL adapter/migrations/RLS (`db-postgres.ts`), `TRUST_PROXY`, `start:web` |
| **Phase 8** | Subscription & SaaS Billing System | Phases 1–7 | `COMPLETED` | `v176` plans/subscriptions/invoices, trials, monthly/annual billing, renewals, upgrades, grace periods, plan limits, HMAC-verified webhook |
| **Phase 9** | Security Hardening, Automated Testing & Production Readiness | Phases 1–8 | `COMPLETED` | Security headers, cross-tenant matrix (`customers`, `expenses`, `supplies`, `products`, `tables`), credential redaction, full `test:brewdesk-suite` |
| **Phase 10** | Cafe Owner Managed Tax & Billing Settings | Phases 1–9 | `PLANNED` | Shared country reference packs vs. tenant-scoped `cafe_settings` / `cafe_tax_rules` (CGST/SGST/IGST, custom taxes, inclusive/exclusive, service/billing charges, product/category overrides), backend-authoritative checkout/QR/POS/server billing, immutable historical `bills` snapshots, `cafe_id` audit log, Owner Dashboard Tax & Billing UI |

---

## Testing & Acceptance Criteria per Phase

- **Phase 1–2:** Cross-cafe `GET`/`POST`/`PUT`/`DELETE` IDOR returns `404`; Super Admin operational access returns `403` without grant; duplicate emails & order numbers work across cafes and reject within one cafe; legacy data survives migration with `foreign_key_check` clean.
- **Phase 3:** Owner approves/rejects/revokes support access; expired grants auto-deny; every privileged action is audited.
- **Phase 4:** Cafe A never receives Cafe B's images, WebSocket KDS/display events, exports, or backups.
- **Phase 5–6:** Suspended cafes block login & public menu; soft-deleted cafes restore cleanly; subdomain & `/c/<slug>` resolve tenant branding.
- **Phase 7–8:** Hosted Express runs without Electron on PostgreSQL + HTTPS; subscription limits & webhook-verified billing enforce entitlements.
- **Phase 9:** Full automated multi-tenant suite + existing POS `npm test` regression pass.
- **Phase 10:** Two-cafe tax/charge isolation (Cafe A cannot read/modify Cafe B's tax or charge rules; Super Admin `403` without support grant), CGST/SGST/IGST & inclusive/exclusive backend-authoritative math across POS/Server/QR checkout, duplicate-tax prevention, historical `bills` snapshot immutability, and `tax_config_audit` logging.
- **Role-Based Dashboard & Design System Redesign:** Applied warm BrewDesk coffee-inspired light theme tokens (`globals.css`), dynamic per-cafe branding (`useCafeIdentity` + `GET /api/cafe/profile` for all cafe staff roles), full permission-gated sidebar navigation (`Sidebar.tsx`), Owner KPI & `SalesTrendChart` + `RecentOrdersCard`, Server `ServerOverviewBar` with live order progress stepper, and Kitchen `KdsOverviewBar` + permission-gated `KdsInventoryPanel` (`GET /api/supplies` with `inventory.view`).
- **Server Live Kitchen Order Tracking & Ready-to-Serve:** Added `POST /api/order-items/:id/serve` (`orders.status.update` / `kitchen.status.update`, strictly transitions `ready -> served` with tenant isolation and `reconcileActiveOrderStatusFromItems`), proxied in `main/server-app.ts`, plus `KitchenOrderTrackingPanel`, `ServerNotificationsBanner`, `CurrentTicketKitchenSection`, and `useServerOrderTracking` in `server-standalone/page.tsx`.
- **Super Admin SaaS Platform Console:** Enriched `getPlatformOverview()`, `listCafes()`, `listPlatformUsers()`, `listPlatformActivity()`, and `super_admin.login` audit logging; added `SuperAdminAnalyticsCharts`, `SuperAdminCafeDetailModal` (lifecycle safeguards + owner-approved support access requests), `SuperAdminSubscriptionsTab`, `SuperAdminUsersAndSupportTab`, `SuperAdminAuditLogsTab`, and dedicated Super Admin navigation in `Sidebar.tsx`.
