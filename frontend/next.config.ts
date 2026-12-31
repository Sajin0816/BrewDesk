import type { NextConfig } from 'next';
import fs from 'node:fs';
import path from 'node:path';
/**
 * NEXT_BUILD_MODE=desktop  →  static export for Electron (FloDesktop)
 * NEXT_BUILD_MODE unset    →  standard Next.js server mode (FloPOS cloud)
 */
const isDesktop = process.env.NEXT_BUILD_MODE === 'desktop';

function readRootAppVersion(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), '..', 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback when built outside monorepo root.
  }
  return '3.17.5';
}

const appVersion = process.env.NEXT_PUBLIC_APP_VERSION?.trim() || readRootAppVersion();

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
  },

  // Static export: required for Electron — served via embedded Express,
  // not file:// so no CORS/routing issues.
  output: isDesktop ? 'export' : undefined,

  // Trailing slashes make static paths predictable: /pos → /pos/index.html
  trailingSlash: isDesktop,

  // Release builds with PostHog credentials emit browser maps for scripts/posthog-sourcemaps.cjs,
  // which uploads and then deletes them; other builds ship no maps.
  productionBrowserSourceMaps:
    isDesktop &&
    Boolean(process.env.POSTHOG_CLI_API_KEY?.trim() && process.env.POSTHOG_CLI_PROJECT_ID?.trim()),

  // next/image optimisation requires a running server; disable for static export.
  images: {
    unoptimized: isDesktop,
  },

  // In browser/Next.js dev or hosted cloud mode, proxy /api/* to the Express backend
  // and map multi-tenant /c/:slug/* & /menu/:slug/* routes to their pages.
  ...(!isDesktop
    ? {
        async rewrites() {
          const backendOrigin =
            process.env.BACKEND_API_ORIGIN?.trim().replace(/\/+$/, '') || 'http://127.0.0.1:3001';
          return [
            {
              source: '/api/:path*',
              destination: `${backendOrigin}/api/:path*`,
            },
            {
              source: '/c/:slug/menu',
              destination: '/menu',
            },
            {
              source: '/c/:slug/menu/:rest*',
              destination: '/menu',
            },
            {
              source: '/menu/:slug',
              destination: '/menu',
            },
            {
              source: '/menu/:slug/table/:tableId',
              destination: '/menu',
            },
            {
              source: '/c/:slug/login',
              destination: '/auth/login',
            },
          ];
        },
      }
    : {}),

  // Silence the "multiple lockfiles / inferred workspace root" warning.
  // Allow imports from /main (countries derivation shared with backend) via alias;
  // root must encompass both frontend/ and main/, so it points at the repo root.
  turbopack: {
    root: path.resolve(process.cwd(), '..'),
    resolveAlias: {
      '@countries': '../main/countries.ts',
    },
  },
};

export default nextConfig;
