'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { DEFAULT_CAFE_BRANDING, normalizeCafeBranding, type CafeBranding } from '@shared/branding';
import api from '@/lib/api';
import { useAuthStore } from '@/store/auth';

export const CAFE_BRANDING_UPDATED_EVENT = 'brewdesk:cafe-branding-updated';

/** Builds CSS custom properties so every surface for a cafe shares its exact brand palette. */
export function buildCafeAccentVars(branding?: Partial<CafeBranding> | null): CSSProperties {
  const primary = branding?.primary_color || DEFAULT_CAFE_BRANDING.primary_color;
  const secondary = branding?.secondary_color || DEFAULT_CAFE_BRANDING.secondary_color;
  const accent = branding?.accent_color || primary;
  return {
    '--flo-accent-solid': primary,
    '--flo-accent-hover': secondary,
    '--flo-accent-tint': `color-mix(in srgb, ${accent} 12%, white)`,
    '--sidebar-primary': primary,
  } as CSSProperties;
}

export function dispatchCafeBrandingUpdated(branding: CafeBranding): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<CafeBranding>(CAFE_BRANDING_UPDATED_EVENT, { detail: branding }));
}

export function useCafeThemeBranding(): CafeBranding | null {
  const token = useAuthStore((s) => s.token);
  const tenantId = useAuthStore((s) => s.currentTenant?.id ?? null);
  const [branding, setBranding] = useState<CafeBranding | null>(null);

  useEffect(() => {
    if (!token || tenantId === null) {
      return;
    }
    let active = true;
    api
      .get('/cafe/profile')
      .then((res) => {
        if (!active) return;
        const raw = (res.data as { cafe?: { branding?: unknown } })?.cafe?.branding;
        if (raw) setBranding(normalizeCafeBranding(raw));
      })
      .catch(() => {});

    const onUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<CafeBranding>).detail;
      if (detail) setBranding(normalizeCafeBranding(detail));
    };
    window.addEventListener(CAFE_BRANDING_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(CAFE_BRANDING_UPDATED_EVENT, onUpdated);
    };
  }, [token, tenantId]);

  return token && tenantId !== null ? branding : null;
}
