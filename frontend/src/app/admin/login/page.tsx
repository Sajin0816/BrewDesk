'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { APP_BRANDING } from '@shared/branding';
import { BrewDeskCupLogo } from '@/components/auth/BrewDeskCupLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/store/auth';

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/super-admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.access_token) {
        setError(data?.error || 'Invalid Super Admin credentials');
        return;
      }
      localStorage.setItem('auth_token', data.access_token);
      if (data.user) localStorage.setItem('auth_user', JSON.stringify(data.user));
      if (Array.isArray(data.tenants) && data.tenants[0]) {
        localStorage.setItem('auth_tenant', JSON.stringify(data.tenants[0]));
      }
      useAuthStore.getState().loadFromStorage();
      toast.success('Signed in to Platform Console');
      router.replace('/super-admin');
    } catch {
      setError('Could not connect to server');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--brewdesk-bg)] text-[var(--brewdesk-cream)] px-4 py-8">
      <div className="w-full max-w-md brewdesk-card-enter">
        <div className="flex flex-col items-center text-center mb-6">
          <BrewDeskCupLogo variant="static" size={88} />
          <h1 className="text-2xl font-bold mt-3 text-[var(--brewdesk-cream)]">
            {APP_BRANDING.appName} Platform
          </h1>
          <p className="text-sm text-[var(--brewdesk-caramel)] mt-1 flex items-center gap-1.5">
            <ShieldCheck className="size-4" />
            Super Admin Console
          </p>
        </div>
        <Card className="bg-[var(--brewdesk-surface)] border border-white/10 text-[var(--brewdesk-cream)] shadow-2xl rounded-2xl">
          <CardContent className="pt-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="sa-email" className="text-[var(--brewdesk-cream)]">
                  Platform Admin Email
                </Label>
                <Input
                  id="sa-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@brewdesk.in"
                  className="bg-[var(--brewdesk-bg)] border-white/15 text-[var(--brewdesk-cream)]"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sa-password" className="text-[var(--brewdesk-cream)]">
                  Password
                </Label>
                <Input
                  id="sa-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="bg-[var(--brewdesk-bg)] border-white/15 text-[var(--brewdesk-cream)]"
                  required
                />
              </div>
              {error && (
                <p className="text-sm text-[var(--brewdesk-caramel)] text-center font-medium">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                disabled={loading}
                className="w-full bg-[var(--brewdesk-caramel)] text-[var(--brewdesk-bg)] font-semibold hover:brightness-110"
                size="lg"
              >
                {loading ? 'Signing in...' : 'Sign In to Platform Console'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
