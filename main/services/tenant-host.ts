import type { Request } from 'express';
import { normalizeCafeBranding, type CafeBranding } from '../../shared/branding';
import { getDatabase } from '../db';

const SLUG_RE = /^[a-z0-9-]{1,80}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const RESERVED_PLATFORM_SUBDOMAINS = new Set(['www', 'admin', 'api', 'app', 'platform']);

export interface PublicCafeInfo {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  currency: string;
  status: string;
  branding: CafeBranding;
}

export function getPlatformBaseDomain(): string | null {
  const raw = process.env.PLATFORM_BASE_DOMAIN?.trim().toLowerCase() ?? '';
  if (!raw) return null;
  const cleaned = raw.replace(/^\.+/, '').replace(/:\d+$/, '');
  return cleaned || null;
}

export function normalizeSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  return SLUG_RE.test(val) ? val : null;
}

export function extractHostname(rawHost: unknown): string {
  if (typeof rawHost !== 'string') return '';
  const first = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '';
  if (first.startsWith('[')) {
    const end = first.indexOf(']');
    return end !== -1 ? first.slice(1, end) : first;
  }
  return first.replace(/:\d+$/, '');
}

export function extractSlugFromHost(rawHost: unknown): string | null {
  const hostname = extractHostname(rawHost);
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    IPV4_RE.test(hostname) ||
    hostname.endsWith('.local')
  ) {
    return null;
  }

  const baseDomain = getPlatformBaseDomain();
  if (!baseDomain) return null;
  if (hostname === baseDomain) return null;
  const suffix = `.${baseDomain}`;
  if (!hostname.endsWith(suffix)) return null;

  const sub = hostname.slice(0, -suffix.length);
  if (!sub || sub.includes('.') || RESERVED_PLATFORM_SUBDOMAINS.has(sub)) {
    return null;
  }
  return normalizeSlug(sub);
}

export function extractSlugFromPath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const match = rawPath.match(/^\/c\/([a-zA-Z0-9-]{1,80})(?:\/|\?|$)/);
  return match ? normalizeSlug(match[1]) : null;
}

export function resolveRequestHostSlug(req: Request): string | null {
  return extractSlugFromHost(req.headers.host || req.hostname);
}

export function resolveTenantSlugFromRequest(req: Request): string | null {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
    string,
    unknown
  >;
  return (
    normalizeSlug(req.query?.slug) ??
    normalizeSlug(body.cafe_slug) ??
    normalizeSlug(body.cafeSlug) ??
    normalizeSlug(body.slug) ??
    normalizeSlug(req.headers['x-cafe-slug']) ??
    resolveRequestHostSlug(req) ??
    extractSlugFromPath(req.originalUrl || req.path)
  );
}

export function resolvePublicCafeBySlug(slug: string): PublicCafeInfo | null {
  const normalized = normalizeSlug(slug);
  if (!normalized) return null;
  const row = getDatabase()
    .prepare(
      `SELECT id, slug, name, description, currency, status, branding_json
       FROM cafes WHERE slug = ? AND deleted_at IS NULL`,
    )
    .get(normalized) as
    | {
        id: string;
        slug: string;
        name: string;
        description: string | null;
        currency: string;
        status: string;
        branding_json: string | null;
      }
    | undefined;
  if (!row) return null;
  let parsedBranding: unknown = {};
  try {
    parsedBranding = JSON.parse(row.branding_json || '{}');
  } catch {
    parsedBranding = {};
  }
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    currency: row.currency,
    status: row.status,
    branding: normalizeCafeBranding(parsedBranding),
  };
}

export function buildCafeBaseUrl(slug: string, fallbackOrigin?: string | null): string {
  const baseDomain = getPlatformBaseDomain();
  if (baseDomain) return `https://${slug}.${baseDomain}`;
  const envBase = process.env.BASE_URL?.trim().replace(/\/+$/, '');
  if (envBase) return `${envBase}/c/${slug}`;
  const origin = fallbackOrigin?.trim().replace(/\/+$/, '');
  if (origin) return `${origin}/c/${slug}`;
  return `/c/${slug}`;
}

export function getTenantBrandingResponse(req: Request): {
  status: 200 | 403 | 404;
  body: Record<string, unknown>;
} {
  const slug =
    normalizeSlug(req.query.slug) ??
    normalizeSlug(req.headers['x-cafe-slug']) ??
    resolveRequestHostSlug(req);
  const platform = { name: 'BrewDesk', tagline: 'Less Managing, More Brewing.' };
  if (!slug) return { status: 200, body: { cafe: null, platform } };

  const cafe = resolvePublicCafeBySlug(slug);
  if (!cafe) return { status: 404, body: { error: 'Cafe not found', code: 'cafe_not_found' } };
  if (cafe.status !== 'active') {
    return {
      status: 403,
      body: {
        error: 'This cafe account is currently suspended or inactive.',
        code: 'cafe_unavailable',
      },
    };
  }
  return {
    status: 200,
    body: {
      cafe: {
        id: cafe.id,
        slug: cafe.slug,
        name: cafe.name,
        description: cafe.description,
        currency: cafe.currency,
        branding: cafe.branding,
        url: buildCafeBaseUrl(cafe.slug),
      },
      platform,
    },
  };
}

export function checkUserCafeAccess(
  db: ReturnType<typeof getDatabase>,
  userId: string,
  expectedSlug?: string | null,
): { ok: true } | { ok: false; status: 403; body: Record<string, unknown> } {
  const row = db
    .prepare('SELECT cafe_id, is_super_admin FROM users WHERE id = ?')
    .get(userId) as { cafe_id: string | null; is_super_admin: number } | undefined;
  if (row && row.is_super_admin !== 1 && row.cafe_id) {
    const cafeRow = db
      .prepare('SELECT slug, status, deleted_at FROM cafes WHERE id = ?')
      .get(row.cafe_id) as { slug: string; status: string; deleted_at?: string | null } | undefined;
    if (
      !cafeRow ||
      cafeRow.deleted_at ||
      cafeRow.status === 'suspended' ||
      cafeRow.status === 'inactive'
    ) {
      return {
        ok: false,
        status: 403,
        body: {
          error: 'This cafe account is currently suspended or inactive. Contact BrewDesk support.',
          code: 'cafe_suspended',
        },
      };
    }
    if (expectedSlug && cafeRow.slug !== expectedSlug) {
      return {
        ok: false,
        status: 403,
        body: { error: 'User does not belong to this cafe.', code: 'tenant_host_mismatch' },
      };
    }
  }
  return { ok: true };
}

export function listScopedPinUsers(
  db: ReturnType<typeof getDatabase>,
  req: Request,
): Array<{ id: string; name: string; role: string }> {
  const slug =
    normalizeSlug(req.query.slug) ??
    normalizeSlug(req.headers['x-cafe-slug']) ??
    resolveRequestHostSlug(req);
  const orderBy = `ORDER BY CASE u.role
    WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 WHEN 'cashier' THEN 3
    WHEN 'server' THEN 4 WHEN 'chef' THEN 5 ELSE 6
  END, u.name COLLATE NOCASE ASC`;
  if (slug) {
    return db
      .prepare(
        `SELECT u.id, u.name, u.role FROM users u JOIN cafes c ON c.id = u.cafe_id
         WHERE u.is_active = 1 AND u.pin_hash IS NOT NULL AND u.is_super_admin = 0
           AND c.slug = ? AND c.deleted_at IS NULL AND c.status = 'active' ${orderBy}`,
      )
      .all(slug) as Array<{ id: string; name: string; role: string }>;
  }
  return db
    .prepare(
      `SELECT u.id, u.name, u.role FROM users u
       WHERE u.is_active = 1 AND u.pin_hash IS NOT NULL AND u.is_super_admin = 0 ${orderBy}`,
    )
    .all() as Array<{ id: string; name: string; role: string }>;
}

export function resolveEffectiveAuthSlug(req: Request): string | null {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
    string,
    unknown
  >;
  return (
    normalizeSlug(body.cafe_slug ?? body.cafeSlug) ??
    normalizeSlug(req.headers['x-cafe-slug']) ??
    resolveRequestHostSlug(req)
  );
}
