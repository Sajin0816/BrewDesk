'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { DEFAULT_CAFE_BRANDING, normalizeCafeBranding, type CafeBranding } from '@shared/branding';
import api from '@/lib/api';
import { useAuthStore } from '@/store/auth';

export const CAFE_BRANDING_UPDATED_EVENT = 'brewdesk:cafe-branding-updated';

export interface CafeIdentity {
  name: string | null;
  logoUrl: string | null;
  branding: CafeBranding;
}

/** Builds CSS custom properties so every surface for a cafe shares its exact brand palette. */
export function buildCafeAccentVars(branding?: Partial<CafeBranding> | null): CSSProperties {
  const primary = branding?.primary_color || DEFAULT_CAFE_BRANDING.primary_color;
  const secondary = branding?.secondary_color || DEFAULT_CAFE_BRANDING.secondary_color;
  const accent = branding?.accent_color || primary;
  return {
    '--flo-accent-solid': primary,
    '--flo-accent-hover': secondary,
    '--flo-accent-tint': `color-mix(in srgb, ${accent} 13%, var(--brewdesk-card))`,
    '--sidebar-primary': primary,
    '--sidebar-accent': `color-mix(in srgb, ${accent} 14%, var(--sidebar))`,
    '--sidebar-accent-foreground': primary,
  } as CSSProperties;
}

export function dispatchCafeBrandingUpdated(branding: CafeBranding): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<CafeBranding>(CAFE_BRANDING_UPDATED_EVENT, { detail: branding }));
}

export function useCafeIdentity(): CafeIdentity | null {
  const token = useAuthStore((s) => s.token);
  const tenantId = useAuthStore((s) => s.currentTenant?.id ?? null);
  const [identity, setIdentity] = useState<CafeIdentity | null>(null);

  useEffect(() => {
    if (!token || tenantId === null) {
      return;
    }
    let active = true;
    api
      .get('/cafe/profile')
      .then((res) => {
        if (!active) return;
        const cafe = (res.data as { cafe?: { name?: string; branding?: unknown } })?.cafe;
        if (cafe?.branding) {
          const branding = normalizeCafeBranding(cafe.branding);
          setIdentity({
            name: typeof cafe.name === 'string' ? cafe.name : null,
            logoUrl: branding.logo_url ?? null,
            branding,
          });
        }
      })
      .catch(() => {});

    const onUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<CafeBranding>).detail;
      if (detail) {
        const branding = normalizeCafeBranding(detail);
        setIdentity((prev) => ({
          name: prev?.name ?? null,
          logoUrl: branding.logo_url ?? null,
          branding,
        }));
      }
    };
    window.addEventListener(CAFE_BRANDING_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(CAFE_BRANDING_UPDATED_EVENT, onUpdated);
    };
  }, [token, tenantId]);

  return token && tenantId !== null ? identity : null;
}

export function useCafeThemeBranding(): CafeBranding | null {
  return useCafeIdentity()?.branding ?? null;
}
