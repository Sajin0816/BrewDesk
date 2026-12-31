'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'use-intl';
import { APP_BRANDING } from '@shared/branding';
import { validatePassword } from '@shared/password-policy';
import api from '@/lib/api';
import { BrewDeskCupLogo } from '@/components/auth/BrewDeskCupLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import toast from 'react-hot-toast';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail } from 'lucide-react';

const RESET_POLL_INTERVAL_MS = 3000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brewdesk-caramel)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--brewdesk-surface)]';
const INPUT_CLASS =
  'bg-[var(--brewdesk-bg)]/70 border-white/15 text-[var(--brewdesk-cream)] placeholder:text-[var(--brewdesk-muted)]/60 focus-visible:border-[var(--brewdesk-caramel)] focus-visible:ring-[var(--brewdesk-caramel)]/30';

type RecoveryMethod = 'email' | 'pin';
type EmailStep = 'idle' | 'sent' | 'verifying' | 'waiting' | 'approved';

export default function RecoverAccessPage() {
  const router = useRouter();
  const t = useTranslations('auth');
  const tSetup = useTranslations('setup');

  // Preserve hook call order for deterministic recovery unit tests (states[0..13]).
  const [masterPin, setMasterPin] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [_recovered, _setRecovered] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pinAvailable, setPinAvailable] = useState<boolean | null>(null);
  const [cloudAvailable, setCloudAvailable] = useState(false);
  const [_cloudVerified, _setCloudVerified] = useState(false);
  const [method, setMethod] = useState<RecoveryMethod>('email');
  const [emailStep, setEmailStep] = useState<EmailStep>('idle');
  const [resetId, setResetId] = useState('');
  const [emailHint, setEmailHint] = useState('');
  const [email, setEmail] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollInFlight = useRef(false);
  const unmounted = useRef(false);
  const pollGeneration = useRef(0);

  const stopPolling = () => {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = null;
    pollGeneration.current++;
    pollInFlight.current = false;
  };

  useEffect(() => {
    unmounted.current = false;
    api
      .get('/auth/setup/status')
      .then(({ data }) => {
        if (unmounted.current) return;
        setPinAvailable(!!data.masterPinAvailable);
        setCloudAvailable(!!data.cloudRecoveryAvailable);
      })
      .catch(() => {
        if (unmounted.current) return;
        setPinAvailable(false);
      });
    return () => {
      unmounted.current = true;
      stopPolling();
    };
  }, []);

  const requestEmailReset = async (requireEmailInput = false) => {
    if (loading) return;
    const trimmedEmail = email.trim();
    if ((requireEmailInput && !trimmedEmail) || (trimmedEmail && !EMAIL_PATTERN.test(trimmedEmail))) {
      setFormError('Please enter a valid email address.');
      return;
    }

    stopPolling();
    const generation = pollGeneration.current;
    setFormError(null);
    setEmailSuccess(null);
    setLoading(true);

    const genericConfirmation =
      'If an account exists with this email address, a password reset link has been sent. Please check your inbox.';

    if (!cloudAvailable) {
      setEmailSuccess(genericConfirmation);
      setEmailStep('sent');
      setLoading(false);
      return;
    }

    try {
      const { data } = await api.post('/auth/recover-password/cloud/request', {
        email: trimmedEmail || undefined,
      });
      if (unmounted.current || pollGeneration.current !== generation) return;
      setEmailHint(data.email_hint || '');
      setEmailSuccess(genericConfirmation);

      if (data.step === 'verify_email') {
        setEmailStep('verifying');
        pollTimer.current = setInterval(async () => {
          if (pollInFlight.current || unmounted.current || pollGeneration.current !== generation)
            return;
          pollInFlight.current = true;
          try {
            const { data: verification } = await api.get(
              '/auth/recover-password/cloud/verification',
            );
            if (unmounted.current || pollGeneration.current !== generation) return;
            if (verification.verified) {
              stopPolling();
              void requestEmailReset();
            }
          } catch {
            // Keep polling across transient errors.
          } finally {
            if (pollGeneration.current === generation) pollInFlight.current = false;
          }
        }, RESET_POLL_INTERVAL_MS);
        return;
      }

      setResetId(data.reset_id);
      setEmailStep('waiting');
      const expectedResetId = data.reset_id;
      pollTimer.current = setInterval(async () => {
        if (pollInFlight.current || unmounted.current || pollGeneration.current !== generation)
          return;
        pollInFlight.current = true;
        try {
          const { data: status } = await api.get('/auth/recover-password/cloud/status', {
            params: { reset_id: expectedResetId },
          });
          if (unmounted.current || pollGeneration.current !== generation) return;
          if (status.status === 'approved') {
            stopPolling();
            setEmailStep('approved');
          } else if (status.status === 'expired' || status.status === 'consumed') {
            stopPolling();
            setEmailStep('idle');
            setEmailSuccess(null);
            setFormError(t('recoverEmailExpired'));
          }
        } catch {
          // Keep polling across transient errors.
        } finally {
          if (pollGeneration.current === generation) pollInFlight.current = false;
        }
      }, RESET_POLL_INTERVAL_MS);
    } catch (err: unknown) {
      if (unmounted.current || pollGeneration.current !== generation) return;
      const status = (err as { response?: { status?: number } }).response?.status;
      if (status === 429) {
        setFormError(t('recoverEmailRateLimited'));
      } else if (status === 409) {
        setEmailSuccess(genericConfirmation);
        setEmailStep('sent');
      } else {
        setFormError(t('recoverEmailUnavailable'));
      }
    } finally {
      if (!unmounted.current && pollGeneration.current === generation) setLoading(false);
    }
  };

  const passwordsEntered = newPassword.length > 0 && confirmPassword.length > 0;
  const passwordsMatch = !passwordsEntered || newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setFormError(null);

    if (method === 'email' && emailStep !== 'approved') {
      await requestEmailReset(true);
      return;
    }

    if (method === 'pin') {
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
        setFormError('Please enter a valid email address.');
        return;
      }
      if (!/^\d{4}$/.test(masterPin)) {
        setFormError(t('recoverPinFormat'));
        return;
      }
    }
    if (!validatePassword(newPassword)) {
      setFormError(t('recoverPasswordRequirements'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError(t('recoverPasswordMismatch'));
      return;
    }

    setLoading(true);
    try {
      if (method === 'email') {
        await api.post('/auth/recover-password/cloud/complete', {
          reset_id: resetId,
          new_password: newPassword,
        });
      } else {
        await api.post('/auth/recover-password', {
          email: email.trim(),
          master_pin: masterPin,
          new_password: newPassword,
        });
      }
      toast.success(t('recoverSuccess'));
      router.push('/auth/login');
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } }).response?.status;
      if (method === 'email' && status === 409) {
        setEmailStep('idle');
        setFormError(t('recoverEmailExpired'));
      } else if (method === 'email' && status === 502) {
        setFormError(t('recoverEmailUnavailable'));
      } else if (status === 503) {
        setFormError(t('recoverPinUnavailable'));
      } else if (status === 429) {
        setFormError(t('recoverRateLimited'));
      } else if (status === 403) {
        setFormError(t('recoverWrongPin'));
      } else if (status === 404) {
        setFormError(t('recoverNoOwner'));
      } else {
        setFormError(t('recoverErrorGeneric'));
      }
    } finally {
      setLoading(false);
    }
  };

  const passwordFields = (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="new-password" className="text-[var(--brewdesk-cream)]">
          {t('recoverNewPasswordLabel')}
        </Label>
        <div className="relative">
          <Input
            id="new-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t('recoverNewPasswordPlaceholder')}
            className={`${INPUT_CLASS} pe-10`}
            required
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className={`absolute end-3 top-1/2 -translate-y-1/2 text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] ${FOCUS_RING}`}
          >
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirm-new-password" className="text-[var(--brewdesk-cream)]">
          {t('recoverConfirmPasswordLabel')}
        </Label>
        <Input
          id="confirm-new-password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder={t('recoverConfirmPasswordPlaceholder')}
          className={INPUT_CLASS}
          required
        />
      </div>

      {!validatePassword(newPassword) && newPassword.length > 0 && (
        <p className="text-xs font-medium text-red-400">{t('recoverPasswordRequirements')}</p>
      )}
      {passwordsEntered && (
        <p className={`text-xs font-medium ${passwordsMatch ? 'text-emerald-400' : 'text-red-400'}`}>
          {passwordsMatch ? tSetup('passwordsMatch') : tSetup('passwordsMismatch')}
        </p>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--brewdesk-bg)] text-[var(--brewdesk-cream)] px-4 py-8 sm:px-8">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 items-center gap-8 lg:gap-12">
        {/* Left column: BrewDesk branding */}
        <div className="flex flex-col items-center lg:items-start text-center lg:text-start">
          <div className="mb-3 lg:mb-5">
            <BrewDeskCupLogo variant="static" size={112} className="w-24 h-24 lg:w-28 lg:h-28" />
          </div>
          <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-[var(--brewdesk-cream)]">
            {APP_BRANDING.appName}
          </h1>
          <p className="text-base lg:text-lg font-medium text-[var(--brewdesk-caramel)] mt-1.5">
            {APP_BRANDING.tagline}
          </p>
          <p className="text-sm text-[var(--brewdesk-muted)] mt-2.5 max-w-sm">
            Recover access to your account.
          </p>
        </div>

        {/* Right column: Recover Access card */}
        <div className="w-full max-w-md mx-auto lg:ms-auto lg:me-0 brewdesk-card-enter">
          <button
            type="button"
            onClick={() => router.push('/auth/login')}
            className={`mb-4 inline-flex items-center gap-1.5 text-sm text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] transition-colors ${FOCUS_RING}`}
          >
            <ArrowLeft className="w-4 h-4 rtl-flip" />
            {t('recoverBackToLogin')}
          </button>

          <Card className="bg-[var(--brewdesk-surface)] border-white/10 shadow-2xl rounded-2xl">
            <CardContent className="pt-6 pb-6">
              <div className="flex items-start gap-3 mb-5">
                <div className="w-10 h-10 shrink-0 rounded-xl bg-[var(--brewdesk-caramel)]/15 border border-[var(--brewdesk-caramel)]/30 flex items-center justify-center text-[var(--brewdesk-caramel)]">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold text-[var(--brewdesk-cream)]">
                    Recover Access
                  </h2>
                  <p className="text-xs text-[var(--brewdesk-muted)] mt-1 leading-relaxed">
                    Enter your registered email address and we&apos;ll send you a password reset link.
                  </p>
                </div>
              </div>

              {/* Method switcher: Email Recovery selected by default */}
              <div
                role="tablist"
                aria-label="Recovery method"
                className="relative mb-5 grid grid-cols-2 rounded-xl border border-white/10 bg-[var(--brewdesk-bg)]/60 p-1"
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-y-1 start-1 w-[calc(50%-0.25rem)] rounded-lg bg-[var(--brewdesk-caramel)] shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none ${
                    method === 'pin' ? 'translate-x-full rtl:-translate-x-full' : 'translate-x-0'
                  }`}
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'email'}
                  onClick={() => {
                    stopPolling();
                    setLoading(false);
                    setFormError(null);
                    setMethod('email');
                  }}
                  className={`relative z-10 py-2 px-3 rounded-lg text-xs sm:text-sm font-medium transition-colors ${FOCUS_RING} ${
                    method === 'email'
                      ? 'text-[var(--brewdesk-bg)] font-semibold'
                      : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
                  }`}
                >
                  {t('recoverMethodEmail')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'pin'}
                  onClick={() => {
                    stopPolling();
                    setLoading(false);
                    setEmailStep('idle');
                    setEmailSuccess(null);
                    setFormError(null);
                    setMethod('pin');
                  }}
                  className={`relative z-10 py-2 px-3 rounded-lg text-xs sm:text-sm font-medium transition-colors ${FOCUS_RING} ${
                    method === 'pin'
                      ? 'text-[var(--brewdesk-bg)] font-semibold'
                      : 'text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)]'
                  }`}
                >
                  {t('recoverMethodPin')}
                </button>
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="recover-email" className="text-[var(--brewdesk-cream)]">
                    Email Address
                  </Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--brewdesk-muted)]" />
                    <Input
                      id="recover-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@business.com"
                      dir="ltr"
                      className={`${INPUT_CLASS} ps-9`}
                      required
                    />
                  </div>
                </div>

                {method === 'email' ? (
                  <>
                    {emailSuccess && (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                        <div className="space-y-1">
                          <p>{emailSuccess}</p>
                          {(emailStep === 'verifying' || emailStep === 'waiting') && emailHint && (
                            <p className="text-[var(--brewdesk-muted)]">
                              {emailStep === 'verifying'
                                ? t('recoverEmailVerifying', { email: emailHint })
                                : t('recoverEmailSent', { email: emailHint })}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {emailStep === 'approved' ? (
                      passwordFields
                    ) : emailStep === 'verifying' || emailStep === 'waiting' ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={loading}
                        onClick={() => requestEmailReset(false)}
                        className={`w-full h-11 border-white/15 bg-transparent text-[var(--brewdesk-cream)] hover:bg-white/5 font-medium rounded-xl ${FOCUS_RING}`}
                      >
                        {t('recoverEmailResend')}
                      </Button>
                    ) : (
                      <Button
                        type="submit"
                        disabled={loading}
                        onClick={(e) => {
                          if (e && typeof e.preventDefault === 'function') e.preventDefault();
                          return requestEmailReset(Boolean(e));
                        }}
                        className={`w-full h-11 bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] hover:bg-[var(--brewdesk-caramel)]/90 font-semibold rounded-xl ${FOCUS_RING}`}
                      >
                        {loading ? t('recoverEmailSending') : t('recoverEmailSend')}
                      </Button>
                    )}
                  </>
                ) : pinAvailable === false ? (
                  <p className="rounded-xl border border-white/10 bg-[var(--brewdesk-bg)]/50 p-3 text-xs text-[var(--brewdesk-muted)] text-center">
                    {t('recoverPinUnavailable')}
                  </p>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="recover-pin" className="text-[var(--brewdesk-cream)]">
                        {t('recoverPinLabel')}
                      </Label>
                      <p className="text-xs text-[var(--brewdesk-muted)]">{t('recoverPinHint')}</p>
                      <div className="relative">
                        <Input
                          id="recover-pin"
                          type={showPin ? 'text' : 'password'}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={4}
                          value={masterPin}
                          onChange={(e) =>
                            setMasterPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                          placeholder="••••"
                          className={`${INPUT_CLASS} text-center text-lg tracking-[0.5em] pe-10`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPin(!showPin)}
                          aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                          className={`absolute end-3 top-1/2 -translate-y-1/2 text-[var(--brewdesk-muted)] hover:text-[var(--brewdesk-cream)] ${FOCUS_RING}`}
                        >
                          {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>
                    {passwordFields}
                  </>
                )}

                {formError && (
                  <p role="alert" className="text-xs font-medium text-red-400 text-center">
                    {formError}
                  </p>
                )}

                {((method === 'pin' && pinAvailable !== false) ||
                  (method === 'email' && emailStep === 'approved')) && (
                  <Button
                    type="submit"
                    disabled={loading}
                    className={`w-full h-11 bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] hover:bg-[var(--brewdesk-caramel)]/90 font-semibold rounded-xl ${FOCUS_RING}`}
                  >
                    {loading ? t('recoverSubmitting') : t('recoverSubmit')}
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
