'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { dispatchCafeBrandingUpdated } from '@/lib/cafe-theme';
import { ExternalLink, Loader2, Palette, Save } from 'lucide-react';
import { DEFAULT_CAFE_BRANDING, type CafeBranding } from '@shared/branding';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/settings/Toggle';

type CafeProfile = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  location: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  opening_hours: string | null;
  currency: string;
  branding: CafeBranding;
};

export default function CafeBrandingPage() {
  const [profile, setProfile] = useState<CafeProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .get('/cafe/profile')
      .then(({ data }) => {
        if (active) setProfile(data.cafe as CafeProfile);
      })
      .catch(() => {
        if (active) toast.error('Could not load cafe profile');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-8 animate-spin text-brand" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center text-sm text-muted-foreground">
        No cafe profile is linked to this account.
      </div>
    );
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const branding = profile.branding ?? DEFAULT_CAFE_BRANDING;

  const setBranding = (patch: Partial<CafeBranding>) => {
    setProfile((curr) =>
      curr ? { ...curr, branding: { ...curr.branding, ...patch } } : curr,
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.put('/cafe/profile', profile);
      const saved = data.cafe as CafeProfile;
      setProfile(saved);
      if (saved?.branding) dispatchCafeBrandingUpdated(saved.branding);
      toast.success('Cafe profile & white-label branding saved');
    } catch {
      toast.error('Could not save cafe branding');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="mx-auto max-w-4xl space-y-6 pb-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Cafe Profile & White-Label Branding
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Customize how your cafe appears on your customer QR menu ({`/menu/${profile.slug}`}).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              window.open(`${origin}/menu/${profile.slug}`, '_blank', 'noopener,noreferrer')
            }
          >
            <ExternalLink className="me-1.5 size-4" />
            Preview Menu
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={saving}
            className="bg-brand text-primary-foreground hover:bg-brand-hover"
          >
            <Save className="me-1.5 size-4" />
            Save Changes
          </Button>
        </div>
      </div>

      {/* Cafe Details */}
      <section className="rounded-2xl border border-border bg-card p-6 shadow-xs space-y-4">
        <h2 className="text-base font-bold text-foreground">Cafe Information</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Cafe Name</label>
            <input
              required
              type="text"
              value={profile.name}
              onChange={(e) => setProfile({ ...profile, name: e.target.value })}
              className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Location</label>
            <input
              type="text"
              value={profile.location ?? ''}
              onChange={(e) => setProfile({ ...profile, location: e.target.value })}
              className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Description</label>
            <textarea
              rows={2}
              value={profile.description ?? ''}
              onChange={(e) => setProfile({ ...profile, description: e.target.value })}
              className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Phone</label>
            <input
              type="text"
              value={profile.phone ?? ''}
              onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
              className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Opening Hours</label>
            <input
              type="text"
              value={profile.opening_hours ?? ''}
              onChange={(e) => setProfile({ ...profile, opening_hours: e.target.value })}
              placeholder="8:00 AM – 11:00 PM"
              className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
        </div>
      </section>

      {/* Theme Colors */}
      <section className="rounded-2xl border border-border bg-card p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="size-4 text-brand" />
          <h2 className="text-base font-bold text-foreground">Customer Menu Theme Colors</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ['primary_color', 'Primary Color'],
              ['secondary_color', 'Secondary Color'],
              ['accent_color', 'Accent Color'],
              ['background_color', 'Background Color'],
              ['text_color', 'Text Color'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between rounded-xl border border-border p-3">
              <div>
                <p className="text-xs font-medium text-foreground">{label}</p>
                <p className="font-mono text-xs text-muted-foreground">{branding[key]}</p>
              </div>
              <input
                type="color"
                value={branding[key]}
                onChange={(e) => setBranding({ [key]: e.target.value })}
                className="h-9 w-12 cursor-pointer rounded border border-border bg-background p-0.5"
              />
            </div>
          ))}
        </div>

        <div>
          <label className="text-xs font-medium text-muted-foreground">Welcome Message</label>
          <input
            type="text"
            value={branding.welcome_message}
            onChange={(e) => setBranding({ welcome_message: e.target.value })}
            className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
          />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-border p-3.5">
          <div>
            <p className="text-sm font-medium text-foreground">Show “Powered by BrewDesk” footer</p>
            <p className="text-xs text-muted-foreground">
              Optional platform attribution on your customer QR menu.
            </p>
          </div>
          <Toggle
            value={branding.show_powered_by_brewdesk}
            onChange={(val) => setBranding({ show_powered_by_brewdesk: val })}
            label="Show Powered by BrewDesk"
          />
        </div>
      </section>
    </form>
  );
}
