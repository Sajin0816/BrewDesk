'use client';

import { useState, useEffect, Suspense, useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations, type AppConfig } from 'use-intl';
import { APP_BRANDING, type CafeBranding } from '@shared/branding';
import { getLandingPage, resolveSafeRedirect } from '@/components/layout/AuthGuard';
import { useAuthStore, StorageUnavailableError } from '@/store/auth';
import { parseLoginFailure } from '@/lib/login-errors';
import { BrewDeskCupLogo } from '@/components/auth/BrewDeskCupLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import toast from 'react-hot-toast';
import {
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  LifeBuoy,
  Mail,
  MessageCircle,
  Ticket,
  UserCheck,
} from 'lucide-react';
import { ROLE_LABEL_KEYS } from '@/lib/i18n-enums';
import {
  SupportTicketForm,
  PRE_LOGIN_SUPPORT_ENDPOINTS,
} from '@/components/support/SupportTicketForm';

interface PinPickerUser {
  id: string;
  name: string;
  role: string;
}

const WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/LxHobzv6d2X81NzrVfMjzo?mode=gi_t';
const LAST_CAFE_SLUG_KEY = 'brewdesk:last_cafe_slug';
const SETUP_STATUS_MAX_RETRIES = 2;
const SETUP_STATUS_RETRY_DELAY_MS = 400;

// Backend enum → leaf key maps for the tenant picker.
type BusinessTypeKey = keyof AppConfig['Messages']['businessType'];

const BUSINESS_TYPE_LEAF_KEYS: Record<string, BusinessTypeKey> = {
  restaurant: 'restaurant',
};

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brewdesk-caramel)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--brewdesk-surface)]';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

function LoginContent() {
  const router = useRouter();
  const pathname = usePathname() || '';
  const searchParams = useSearchParams();
  const pathSlugMatch = pathname.match(/^\/c\/([a-zA-Z0-9-]{1,80})(?:\/|$)/);
  const urlCafeSlug =
    searchParams.get('slug')?.trim().toLowerCase() ||
    (pathSlugMatch?.[1] ? pathSlugMatch[1].toLowerCase() : null);
  const rememberedCafeSlug =
    typeof window !== 'undefined' && !urlCafeSlug
      ? (() => {
          try {
            return window.localStorage?.getItem(LAST_CAFE_SLUG_KEY)?.trim().toLowerCase() || null;
          } catch {
            return null;
          }
        })()
      : null;
  const tenantSlug = urlCafeSlug || rememberedCafeSlug;
  const { login, pinLogin, selectTenant, user, tenants, currentTenant, loadFromStorage } =
    useAuthStore();
  const t = useTranslations('auth');
  const tStaff = useTranslations('staff');
  const tCommon = useTranslations('common');
  const tBusinessType = useTranslations('businessType');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [ticketDialogOpen, setTicketDialogOpen] = useState(false);
  const [pinUsers, setPinUsers] = useState<PinPickerUser[]>([]);
  const [selectedPinUser, setSelectedPinUser] = useState<PinPickerUser | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinShakeKey, setPinShakeKey] = useState(0);
  const [loginPortal, setLoginPortal] = useState<'owner' | 'staff'>('owner');
  const [signInMode, setSignInMode] = useState<'pin' | 'password' | null>(null);
  const [tenantCafe, setTenantCafe] = useState<{
    slug: string;
    name: string;
    description: string | null;
    branding: CafeBranding;
  } | null>(null);
  const tSupport = useTranslations('support');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const slugQuery = tenantSlug ? `?slug=${encodeURIComponent(tenantSlug)}` : '';

    const checkSetupStatus = (attempt: number) => {
      fetch('/api/auth/setup/status', { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (active && data?.needsSetup) router.replace('/setup');
        })
        .catch((err) => {
          if (
            !active ||
            (err instanceof Error && (err.name === 'CanceledError' || err.name === 'AbortError'))
          )
            return;
          if (attempt < SETUP_STATUS_MAX_RETRIES) {
            retryTimer = setTimeout(() => {
              if (active) checkSetupStatus(attempt + 1);
            }, SETUP_STATUS_RETRY_DELAY_MS);
          }
        });
    };

    checkSetupStatus(0);

    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && data.status !== 'ok') {
          setDbError(data.db || t('dbErrorPrefix'));
        }
      })
      .catch(() => {});

    fetch(`/api/auth/tenant-branding${slugQuery}`, { signal: controller.signal })
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!active) return;
        if (!r.ok) {
          if (data?.error) setDbError(data.error);
          return;
        }
        if (data?.cafe) {
          setTenantCafe(data.cafe);
          if (typeof window !== 'undefined' && data.cafe.slug) {
            try {
              window.localStorage.setItem(LAST_CAFE_SLUG_KEY, String(data.cafe.slug));
            } catch {
              // ignore storage errors
            }
          }
        }
      })
      .catch(() => {});

    fetch(`/api/auth/pin-users${slugQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.users)) {
          setPinUsers(data.users);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      controller.abort();
    };
  }, [router, tenantSlug, t]);

  useEffect(() => {
    loadFromStorage();
  }, [loadFromStorage]);

  const handleTenantSelect = useCallback(
    async (tenantId: number) => {
      setLoading(true);
      try {
        await selectTenant(tenantId);
        // useEffect on currentTenant will handle the redirect
      } catch {
        toast.error(t('selectBusinessFailed'));
      } finally {
        setLoading(false);
      }
    },
    [selectTenant, t],
  );

  useEffect(() => {
    // Navigate to landing page once user and tenant are selected (auto-selection handled in auth store).
    if (user && currentTenant) {
      router.push(
        resolveSafeRedirect(searchParams.get('redirect')) ?? getLandingPage(currentTenant),
      );
    }
  }, [user, currentTenant, router, searchParams]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLoginError(null);
    try {
      await login(email, password, rememberMe, tenantSlug ?? undefined);
      toast.success(t('signInSuccess'));
    } catch (err: unknown) {
      if (err instanceof StorageUnavailableError) {
        // Server login succeeded but the session could not be persisted.
        setLoginError(t('storageUnavailable'));
      } else {
        const failure = parseLoginFailure(err);
        if (failure.status === 401) {
          const remaining = failure.attemptsRemaining;
          if (remaining === 0) {
            // Just got locked out
            const mins = failure.lockoutMinutes ?? 15;
            setLoginError(t('lockedOut', { minutes: mins }));
          } else if (typeof remaining === 'number' && remaining < 4) {
            // Warn only when getting close (≤ 4 remaining to avoid noise on first attempt)
            setLoginError(
              t('invalidCredentials') + ' ' + t('attemptsRemaining', { count: remaining }),
            );
          } else {
            setLoginError(t('invalidCredentials'));
          }
        } else if (failure.status === 429) {
          // Middleware-level lockout (authRateLimit window exhausted)
          setLoginError(t('lockedOut', { minutes: 15 }));
        } else if (failure.status === undefined) {
          // No HTTP response at all: the server was unreachable (network).
          setLoginError(t('connectionFailed'));
        } else {
          // Other server-side failures belong under the database/setup banner.
          setDbError(t('loginFailed'));
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePinLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPinUser || pin.length < 4) return;
    setLoading(true);
    setPinError(null);
    try {
      await pinLogin(selectedPinUser.id, pin, rememberMe, tenantSlug ?? undefined);
      toast.success(t('signInSuccess'));
    } catch (err: unknown) {
      if (err instanceof StorageUnavailableError) {
        setPinError(t('storageUnavailable'));
      } else {
        const failure = parseLoginFailure(err);
        if (failure.status === 401) {
          const remaining = failure.attemptsRemaining;
          if (remaining === 0) {
            const mins = failure.lockoutMinutes ?? 15;
            setPinError(t('lockedOut', { minutes: mins }));
          } else if (typeof remaining === 'number' && remaining < 4) {
            setPinError(
              t('invalidCredentials') + ' ' + t('attemptsRemaining', { count: remaining }),
            );
          } else {
            setPinError(t('invalidCredentials'));
          }
        } else if (failure.status === 429) {
          const mins = failure.lockoutMinutes ?? 15;
          setPinError(t('lockedOut', { minutes: mins }));
        } else if (failure.status === undefined) {
          setPinError(t('connectionFailed'));
        } else {
          setPinError(t('loginFailed'));
        }
      }
      setPin('');
      setPinShakeKey((prev) => prev + 1);
    } finally {
      setLoading(false);
    }
  };

  const shouldShowTenantSelect = !!(
    user &&
    (tenants.length > 1 || searchParams.get('select_tenant') === 'true')
  );

  if (shouldShowTenantSelect) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--brewdesk-bg)] text-[var(--brewdesk-cream)] px-4 py-8">
        <div className="w-full max-w-md brewdesk-card-enter">
          <Card className="bg-[var(--brewdesk-surface)] border border-white/10 text-[var(--brewdesk-cream)] shadow-2xl rounded-2xl">
            <CardContent className="pt-6">
              <h2 className="text-2xl font-bold mb-2 text-[var(--brewdesk-cream)]">
                {t('selectBusiness')}
              </h2>
              <p className="text-[var(--brewdesk-muted)] text-sm mb-6">{t('selectBusinessHint')}</p>
              <div className="space-y-3">
                {tenants.map((tenant) => {
                  const businessTypeKey = tenant.business_type
                    ? BUSINESS_TYPE_LEAF_KEYS[tenant.business_type]
                    : undefined;
                  const roleKey = tenant.role ? ROLE_LABEL_KEYS[tenant.role] : undefined;
                  return (
                    <button
                      key={tenant.id}
                      onClick={() => handleTenantSelect(tenant.id)}
                      disabled={loading}
                      className={`w-full text-start p-4 border border-white/10 bg-[var(--brewdesk-bg)]/60 rounded-xl hover:border-[var(--brewdesk-caramel)] hover:-translate-y-0.5 transition-all duration-150 motion-reduce:hover:translate-y-0 group ${FOCUS_RING}`}
                    >
                      <div className="font-semibold text-[var(--brewdesk-cream)] group-hover:text-[var(--brewdesk-caramel)] transition-colors">
                        {tenant.business_name}
                      </div>
                      <div className="text-sm text-[var(--brewdesk-muted)] mt-0.5">
                        {businessTypeKey
                          ? tBusinessType(businessTypeKey)
                          : (tenant.business_type ?? '')}{' '}
                        &middot; {roleKey ? tStaff(roleKey) : (tenant.role ?? '')}
                      </div>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const activeSignInMode =
    signInMode !== null
      ? signInMode
      : loginPortal === 'staff' && pinUsers.length > 0 && !email && !password
        ? 'pin'
        : 'password';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--brewdesk-bg)] text-[var(--brewdesk-cream)] px-4 py-8 sm:px-8">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 items-center gap-8 lg:gap-12">
        {/* Left column on desktop, centered brand header on mobile */}
        <div className="flex flex-col items-center lg:items-start text-center lg:text-start">
          <div className="mb-3 lg:mb-5">
            {tenantCafe?.branding?.logo_url ? (
              <img
                src={tenantCafe.branding.logo_url}
                alt={tenantCafe.name}
                className="w-24 h-24 lg:w-28 lg:h-28 rounded-2xl object-cover border border-white/10 shadow-md"
              />
            ) : (
              <BrewDeskCupLogo variant="static" size={112} className="w-24 h-24 lg:w-28 lg:h-28" />
            )}
          </div>
          <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-[var(--brewdesk-cream)]">
            {tenantCafe ? tenantCafe.name : APP_BRANDING.appName}
          </h1>
          <p className="text-base lg:text-lg font-medium text-[var(--brewdesk-caramel)] mt-1.5">
            {tenantCafe
              ? tenantCafe.description || tenantCafe.branding?.welcome_message || APP_BRANDING.tagline
              : APP_BRANDING.tagline}
          </p>
          <p className="text-sm text-[var(--brewdesk-muted)] mt-2.5 max-w-sm">
            {t('signInTitle')}
          </p>
        </div>

        {/* Right column: Sign-in card */}
        <div className="w-full max-w-md mx-auto lg:ms-auto lg:me-0 brewdesk-card-enter">
          {dbError && (
            <div className="mb-4 rounded-xl border border-[var(--brewdesk-caramel)]/50 bg-[var(--brewdesk-caramel)]/10 px-4 py-3 text-sm text-[var(--brewdesk-cream)]">
              <strong className="text-[var(--brewdesk-caramel)]">{t('dbErrorPrefix')}</strong>{' '}
              {dbError}
            </div>
          )}

          {/* Owner vs Staff entry selector (UI convenience only; server JWT enforces actual role) */}
          <div
            role="group"
            aria-label="Login type"
            data-testid="login-portal-toggle"
            className="mb-3 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[var(--brewdesk-surface)] p-1"
          >
            <button
              type="button"
              data-testid="login-portal-owner"
              onClick={() => {
                setLoginPortal('owner');
                setSignInMode('password');
                setSelectedPinUser(null);
                setPinError(null);
              }}
              className={`rounded-lg py-2 px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                loginPortal === 'owner'
                  ? 'bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] font-semibold'
                  : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
              }`}
            >
              Owner Login
            </button>
            <button
              type="button"
              data-testid="login-portal-staff"
              onClick={() => {
                setLoginPortal('staff');
                setSignInMode(pinUsers.length > 0 ? 'pin' : 'password');
                setLoginError(null);
              }}
              className={`rounded-lg py-2 px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                loginPortal === 'staff'
                  ? 'bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] font-semibold'
                  : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
              }`}
            >
              Staff Login
            </button>
          </div>

          {pinUsers.length > 0 && (
            <div
              role="tablist"
              data-testid="signin-mode-toggle"
              className="relative mb-4 grid grid-cols-2 rounded-xl border border-white/10 bg-[var(--brewdesk-surface)] p-1"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-1 start-1 w-[calc(50%-0.25rem)] rounded-lg bg-[var(--brewdesk-caramel)] shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none ${
                  activeSignInMode === 'password' ? 'translate-x-full' : 'translate-x-0'
                }`}
              />
              <button
                type="button"
                role="tab"
                aria-selected={activeSignInMode === 'pin'}
                data-testid="signin-mode-pin"
                onClick={() => {
                  setSignInMode('pin');
                  setEmail('');
                  setPassword('');
                  setLoginError(null);
                }}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                  activeSignInMode === 'pin'
                    ? 'text-[var(--brewdesk-bg)] font-semibold'
                    : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
                }`}
              >
                <KeyRound className="size-4 shrink-0" />
                <span className="truncate">{t('quickSwitchTitle')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSignInMode === 'password'}
                data-testid="signin-mode-password"
                onClick={() => {
                  setSignInMode('password');
                  setSelectedPinUser(null);
                  setPin('');
                  setPinError(null);
                }}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-sm font-medium transition-colors ${FOCUS_RING} ${
                  activeSignInMode === 'password'
                    ? 'text-[var(--brewdesk-bg)] font-semibold'
                    : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
                }`}
              >
                <Mail className="size-4 shrink-0" />
                <span className="truncate">{t('password')}</span>
              </button>
            </div>
          )}

          {activeSignInMode === 'pin' ? (
            <Card
              data-testid="pin-user-picker"
              className="bg-[var(--brewdesk-surface)] border border-white/10 text-[var(--brewdesk-cream)] shadow-2xl rounded-2xl"
            >
              <CardContent className="pt-5">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--brewdesk-cream)] flex items-center gap-1.5">
                      <KeyRound className="size-4 text-[var(--brewdesk-caramel)]" />
                      {t('quickSwitchTitle')}
                    </h2>
                    <p className="text-xs text-[var(--brewdesk-muted)] mt-0.5">
                      {t('quickSwitchSubtitle')}
                    </p>
                  </div>
                </div>
                {selectedPinUser ? (
                  <form
                    key={selectedPinUser.id}
                    onSubmit={handlePinLogin}
                    data-testid="pin-login-form"
                    className="space-y-3 brewdesk-card-enter"
                  >
                    <div className="flex items-center justify-between rounded-xl border border-[var(--brewdesk-caramel)]/40 bg-[var(--brewdesk-caramel)]/10 px-3 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <UserCheck className="size-4 text-[var(--brewdesk-caramel)] shrink-0" />
                        <span className="font-semibold text-sm truncate text-[var(--brewdesk-cream)]">
                          {selectedPinUser.name}
                        </span>
                      </div>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-[var(--brewdesk-cream)] capitalize shrink-0">
                        {ROLE_LABEL_KEYS[selectedPinUser.role]
                          ? tStaff(ROLE_LABEL_KEYS[selectedPinUser.role])
                          : selectedPinUser.role}
                      </span>
                    </div>
                    <div
                      key={pinShakeKey}
                      className={`space-y-2 ${pinShakeKey > 0 ? 'brewdesk-pin-shake' : ''}`}
                    >
                      <Label htmlFor="pin-login-input" className="text-[var(--brewdesk-cream)]">
                        {t('enterPinFor', { name: selectedPinUser.name })}
                      </Label>
                      <Input
                        id="pin-login-input"
                        data-testid="pin-login-input"
                        type="password"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={6}
                        autoComplete="off"
                        autoFocus
                        dir="ltr"
                        value={pin}
                        onChange={(e) => {
                          setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                          if (pinError) setPinError(null);
                        }}
                        placeholder="••••"
                        className={`text-center tracking-widest text-lg font-mono bg-[var(--brewdesk-bg)] border-white/15 text-[var(--brewdesk-cream)] placeholder:text-[var(--brewdesk-muted)]/60 ${FOCUS_RING}`}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2" dir="ltr">
                      {(['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const).map((digit) => (
                        <Button
                          key={digit}
                          type="button"
                          variant="outline"
                          data-testid={`pin-pad-digit-${digit}`}
                          onClick={() => {
                            setPin((prev) => (prev.length < 6 ? prev + digit : prev));
                            if (pinError) setPinError(null);
                          }}
                          className={`h-11 text-base font-semibold tabular-nums bg-[var(--brewdesk-bg)]/80 border-white/10 text-[var(--brewdesk-cream)] hover:bg-white/10 hover:border-[var(--brewdesk-caramel)]/60 ${FOCUS_RING}`}
                        >
                          {digit}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        data-testid="pin-pad-clear"
                        onClick={() => {
                          setPin('');
                          setPinError(null);
                        }}
                        className={`h-11 text-xs font-medium bg-[var(--brewdesk-bg)]/80 border-white/10 text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] hover:bg-white/10 ${FOCUS_RING}`}
                      >
                        {tCommon('clear')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        data-testid={`pin-pad-digit-0`}
                        onClick={() => {
                          setPin((prev) => (prev.length < 6 ? prev + '0' : prev));
                          if (pinError) setPinError(null);
                        }}
                        className={`h-11 text-base font-semibold tabular-nums bg-[var(--brewdesk-bg)]/80 border-white/10 text-[var(--brewdesk-cream)] hover:bg-white/10 hover:border-[var(--brewdesk-caramel)]/60 ${FOCUS_RING}`}
                      >
                        0
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        data-testid="pin-pad-backspace"
                        aria-label={tCommon('delete')}
                        onClick={() => {
                          setPin((prev) => prev.slice(0, -1));
                          if (pinError) setPinError(null);
                        }}
                        className={`h-11 bg-[var(--brewdesk-bg)]/80 border-white/10 text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] hover:bg-white/10 ${FOCUS_RING}`}
                      >
                        <Delete className="size-4" />
                      </Button>
                    </div>
                    {pinError && (
                      <p
                        data-testid="pin-login-error"
                        className="text-sm text-[var(--brewdesk-caramel)] text-center font-medium"
                      >
                        {pinError}
                      </p>
                    )}
                    <div className="flex gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        data-testid="pin-login-cancel"
                        onClick={() => {
                          setSelectedPinUser(null);
                          setPin('');
                          setPinError(null);
                        }}
                        className={`flex-1 bg-transparent border-white/15 text-[var(--brewdesk-cream)] hover:bg-white/10 ${FOCUS_RING}`}
                      >
                        {tCommon('cancel')}
                      </Button>
                      <Button
                        type="submit"
                        data-testid="pin-login-submit"
                        disabled={loading || pin.length < 4}
                        className={`flex-1 bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] font-semibold hover:brightness-110 disabled:opacity-50 ${FOCUS_RING}`}
                      >
                        {loading ? t('signingIn') : t('signIn')}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-0.5">
                    {pinUsers.map((u) => {
                      const roleKey = ROLE_LABEL_KEYS[u.role];
                      return (
                        <button
                          key={u.id}
                          type="button"
                          data-testid={`pin-user-tile-${u.id}`}
                          data-user-name={u.name}
                          data-user-role={u.role}
                          onClick={() => {
                            setSelectedPinUser(u);
                            setPin('');
                            setPinError(null);
                            setPinShakeKey(0);
                          }}
                          className={`group flex items-center gap-2.5 rounded-xl border border-white/10 bg-[var(--brewdesk-bg)]/70 p-3 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--brewdesk-caramel)]/70 hover:bg-[var(--brewdesk-bg)] motion-reduce:hover:translate-y-0 ${FOCUS_RING}`}
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--brewdesk-caramel)]/20 border border-[var(--brewdesk-caramel)]/35 text-xs font-bold text-[var(--brewdesk-caramel)]">
                            {getInitials(u.name)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-sm text-[var(--brewdesk-cream)] truncate">
                              {u.name}
                            </span>
                            <span className="mt-0.5 inline-block text-xs px-2 py-0.5 rounded-full bg-white/5 text-[var(--brewdesk-muted)] capitalize">
                              {roleKey ? tStaff(roleKey) : u.role}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card className="bg-[var(--brewdesk-surface)] border border-white/10 text-[var(--brewdesk-cream)] shadow-2xl rounded-2xl">
              <CardContent className="pt-6">
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="email" className="text-[var(--brewdesk-cream)]">
                      {t('email')}
                    </Label>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onFocus={() => setSignInMode('password')}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('emailPlaceholder')}
                      dir="ltr"
                      className={`bg-[var(--brewdesk-bg)] border-white/15 text-[var(--brewdesk-cream)] placeholder:text-[var(--brewdesk-muted)]/60 ${FOCUS_RING}`}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password" className="text-[var(--brewdesk-cream)]">
                      {t('password')}
                    </Label>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onFocus={() => setSignInMode('password')}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t('passwordPlaceholder')}
                        className={`pe-10 bg-[var(--brewdesk-bg)] border-white/15 text-[var(--brewdesk-cream)] placeholder:text-[var(--brewdesk-muted)]/60 ${FOCUS_RING}`}
                        required
                      />
                      <button
                        type="button"
                        data-testid="password-visibility-toggle"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword(!showPassword)}
                        className={`absolute end-3 top-1/2 -translate-y-1/2 text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] rounded p-0.5 ${FOCUS_RING}`}
                        tabIndex={-1}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-[var(--brewdesk-muted)] select-none cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className={`rounded border-white/20 bg-[var(--brewdesk-bg)] accent-[var(--brewdesk-caramel)] ${FOCUS_RING}`}
                    />
                    {t('rememberMe')}
                  </label>
                  {loginError && (
                    <p className="text-sm text-[var(--brewdesk-caramel)] text-center font-medium">
                      {loginError}
                    </p>
                  )}
                  <Button
                    type="submit"
                    disabled={loading}
                    className={`w-full bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] font-semibold hover:brightness-110 disabled:opacity-50 ${FOCUS_RING}`}
                    size="lg"
                  >
                    {loading ? t('signingIn') : t('signIn')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => router.push('/auth/recover')}
                    className={`w-full text-center text-sm text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] transition-colors rounded py-1 ${FOCUS_RING}`}
                  >
                    {t('forgotPasswordLink')}
                  </button>
                </form>
              </CardContent>
            </Card>
          )}

          <div className="mt-4 flex justify-center">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] hover:bg-white/5 ${FOCUS_RING}`}
                >
                  <LifeBuoy className="size-4" />
                  {tSupport('menuLabel')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="bg-[var(--brewdesk-surface)] border-white/10 text-[var(--brewdesk-cream)]"
              >
                <DropdownMenuItem
                  onClick={() => window.setTimeout(() => setTicketDialogOpen(true), 0)}
                  className="focus:bg-white/10 focus:text-[var(--brewdesk-cream)]"
                >
                  <Ticket className="size-4" />
                  {tSupport('menuSubmitTicket')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  asChild
                  className="focus:bg-white/10 focus:text-[var(--brewdesk-cream)]"
                >
                  <a href={WHATSAPP_COMMUNITY_URL} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="size-4" />
                    {tSupport('menuWhatsapp')}
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <Dialog open={ticketDialogOpen} onOpenChange={setTicketDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{tSupport('dialogTitle')}</DialogTitle>
          </DialogHeader>
          <SupportTicketForm
            endpoints={PRE_LOGIN_SUPPORT_ENDPOINTS}
            showDiagnosticsPreview={false}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginContent />
    </Suspense>
  );
}
