/**
 * Centralized BrewDesk platform branding & per-cafe white-label branding types.
 * Platform identity (BrewDesk) is kept strictly separate from each cafe's own branding.
 */
export const APP_BRANDING = {
  appName: 'BrewDesk',
  shortName: 'BrewDesk',
  tagline: 'Less Managing, More Brewing.',
  welcomeMessage: 'Welcome to',
  primaryColor: '#E85A4F',
  secondaryColor: '#8B2620',
  softSurfaceColor: '#FFF1EF',
  onboardingFeeInr: 15000,
  logoPath: '/icon-192.png',
  favicon32Path: '/favicon-32x32.png',
  favicon16Path: '/favicon-16x16.png',
  appleTouchIconPath: '/apple-touch-icon.png',
} as const;

export interface CafeBranding {
  logo_url: string;
  cover_image_url: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  background_color: string;
  text_color: string;
  welcome_message: string;
  show_powered_by_brewdesk: boolean;
}

export const DEFAULT_CAFE_BRANDING: CafeBranding = {
  logo_url: '',
  cover_image_url: '',
  primary_color: '#E85A4F',
  secondary_color: '#8B2620',
  accent_color: '#E85A4F',
  background_color: '#FFFFFF',
  text_color: '#1F1919',
  welcome_message: 'Welcome to',
  show_powered_by_brewdesk: false,
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function normalizeCafeBranding(input: unknown): CafeBranding {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pickColor = (key: keyof CafeBranding, fallback: string) => {
    const val = src[key];
    return typeof val === 'string' && HEX_COLOR.test(val.trim()) ? val.trim() : fallback;
  };
  const pickText = (key: keyof CafeBranding, max: number, fallback: string) => {
    const val = src[key];
    return typeof val === 'string' ? val.trim().slice(0, max) : fallback;
  };
  return {
    logo_url: pickText('logo_url', 300_000, DEFAULT_CAFE_BRANDING.logo_url),
    cover_image_url: pickText('cover_image_url', 600_000, DEFAULT_CAFE_BRANDING.cover_image_url),
    primary_color: pickColor('primary_color', DEFAULT_CAFE_BRANDING.primary_color),
    secondary_color: pickColor('secondary_color', DEFAULT_CAFE_BRANDING.secondary_color),
    accent_color: pickColor('accent_color', DEFAULT_CAFE_BRANDING.accent_color),
    background_color: pickColor('background_color', DEFAULT_CAFE_BRANDING.background_color),
    text_color: pickColor('text_color', DEFAULT_CAFE_BRANDING.text_color),
    welcome_message: pickText('welcome_message', 120, DEFAULT_CAFE_BRANDING.welcome_message),
    show_powered_by_brewdesk:
      typeof src.show_powered_by_brewdesk === 'boolean'
        ? src.show_powered_by_brewdesk
        : DEFAULT_CAFE_BRANDING.show_powered_by_brewdesk,
  };
}
