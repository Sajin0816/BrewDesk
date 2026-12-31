'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { KeyRound, ShieldAlert, Trash2, X } from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface CafeDetailSummary {
  id: string;
  slug: string;
  name: string;
  location: string | null;
  status: string;
  owner_email: string | null;
  owner_name: string | null;
  staff_count?: number;
  created_at?: string;
  deleted_at?: string | null;
}

export function SuperAdminCafeDetailModal({
  cafe,
  onClose,
  onUpdated,
}: {
  cafe: CafeDetailSummary | null;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState('read_only');
  const [duration, setDuration] = useState('60');
  const [deleteSlug, setDeleteSlug] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  if (!cafe) return null;

  const requestSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      toast.error('Please describe why support access is needed');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/super-admin/cafes/${cafe.id}/support-access`, {
        reason: reason.trim(),
        scope,
        duration_minutes: Number(duration) || 60,
      });
      toast.success('Support access request sent to cafe owner for approval');
      setReason('');
      await onUpdated();
    } catch {
      toast.error('Failed to submit support access request');
    } finally {
      setBusy(false);
    }
  };

  const handleSoftDelete = async () => {
    setBusy(true);
    try {
      await api.post(`/super-admin/cafes/${cafe.id}/soft-delete`, {
        reason: 'Archived by Super Admin',
      });
      toast.success(`${cafe.name} moved to deleted state (recoverable)`);
      await onUpdated();
      onClose();
    } catch {
      toast.error('Could not soft-delete cafe');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setBusy(true);
    try {
      await api.post(`/super-admin/cafes/${cafe.id}/restore`);
      toast.success(`${cafe.name} restored`);
      await onUpdated();
      onClose();
    } catch {
      toast.error('Could not restore cafe');
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.delete(`/super-admin/cafes/${cafe.id}`, {
        data: { confirm_slug: deleteSlug.trim(), password: deletePassword },
      });
      toast.success(`${cafe.name} permanently deleted`);
      await onUpdated();
      onClose();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Permanent deletion failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">{cafe.name}</h2>
            <p className="text-xs text-muted-foreground">
              ID: {cafe.id} · Slug: {cafe.slug} · Status: <strong className="uppercase">{cafe.status}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-muted-foreground hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div className="rounded-xl border border-border bg-background/60 p-3">
            <p className="text-muted-foreground">Owner Account</p>
            <p className="mt-0.5 font-semibold text-foreground">{cafe.owner_name || '—'}</p>
            <p className="text-muted-foreground">{cafe.owner_email || '—'}</p>
          </div>
          <div className="rounded-xl border border-border bg-background/60 p-3">
            <p className="text-muted-foreground">Platform Metadata</p>
            <p className="mt-0.5 font-semibold text-foreground">
              Staff accounts: {cafe.staff_count ?? 0}
            </p>
            <p className="text-muted-foreground">Location: {cafe.location || '—'}</p>
          </div>
        </div>

        {/* Owner-Approved Support Access Request */}
        <form onSubmit={requestSupport} className="rounded-xl border border-border bg-background/40 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound size={15} className="text-brand" />
            Request Owner-Approved Support Access
          </div>
          <p className="text-xs text-muted-foreground">
            Private orders, bills, customers, and inventory remain hidden unless the cafe owner approves this time-limited request.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Label className="text-xs">Reason</Label>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Troubleshoot printer or tax setup"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Duration (mins)</Label>
              <Input
                type="number"
                min={15}
                max={480}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs"
            >
              <option value="read_only">Read-only diagnostics</option>
              <option value="settings_support">Settings &amp; diagnostics</option>
            </select>
            <Button type="submit" size="sm" disabled={busy}>
              Request Owner Approval
            </Button>
          </div>
        </form>

        {/* Lifecycle Safeguards: Soft Delete, Restore, Permanent Delete */}
        <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-700 dark:text-red-300">
            <ShieldAlert size={15} />
            Account Lifecycle &amp; Deletion Safeguards
          </div>
          <div className="flex flex-wrap gap-2">
            {cafe.deleted_at ? (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={handleRestore}>
                Restore Deleted Cafe
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={handleSoftDelete}>
                Soft Delete (Recoverable)
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy || !cafe.deleted_at}
              onClick={() => setConfirmPermanent((v) => !v)}
            >
              <Trash2 size={14} className="me-1" />
              Permanent Delete
            </Button>
          </div>
          {!cafe.deleted_at && (
            <p className="text-[11px] text-muted-foreground">
              Cafes must be soft-deleted first before permanent deletion can be confirmed.
            </p>
          )}
          {confirmPermanent && cafe.deleted_at && (
            <form onSubmit={handlePermanentDelete} className="space-y-2.5 pt-2 border-t border-red-500/20">
              <p className="text-xs text-red-700 dark:text-red-300">
                This permanently purges all tenant data for <strong>{cafe.slug}</strong> and cannot be undone.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  value={deleteSlug}
                  onChange={(e) => setDeleteSlug(e.target.value)}
                  placeholder={`Type "${cafe.slug}"`}
                  required
                />
                <Input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Super Admin password"
                  required
                />
              </div>
              <Button type="submit" size="sm" variant="destructive" disabled={busy}>
                Confirm Permanent Deletion
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
