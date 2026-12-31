'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Pencil,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import {
  DEFAULT_ORDERING_SITE,
  DEFAULT_TABLE_QR_DESIGN,
  type OrderingSiteSettings,
  type TableQrCode,
  type TableQrDesign,
} from '@shared/table-qr';
import api from '@/lib/api';
import { downloadBlob } from '@/lib/download';
import { exportHtmlDocumentAsPdf } from '@/lib/export-pdf';
import { buildCardsHtml, cardToPng, safeFileName, type RenderedCard } from '@/lib/table-qr-output';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/settings/Toggle';

type Overview = {
  codes: TableQrCode[];
  site?: OrderingSiteSettings;
  design: TableQrDesign;
  domain: string | null;
  store_name: string;
  language: string;
};

type FilterKind = 'all' | 'active' | 'disabled' | 'table' | 'counter';

export default function QrManagementPage() {
  const [state, setState] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKind>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [renderedMap, setRenderedMap] = useState<Map<string, RenderedCard>>(new Map());

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showDesignPanel, setShowDesignPanel] = useState(false);
  const [designDraft, setDesignDraft] = useState<TableQrDesign>(DEFAULT_TABLE_QR_DESIGN);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const qrUrlFor = useCallback(
    (code: TableQrCode) => code.link ?? `${origin}/menu?t=${code.token}`,
    [origin],
  );

  const applyOverview = useCallback(
    async (overview: Overview) => {
      setState(overview);
      setDesignDraft(overview.design ?? DEFAULT_TABLE_QR_DESIGN);
      const renderRes = await api.post('/table-qr/render', {
        base_url: origin || undefined,
      });
      const cards = (renderRes.data?.cards ?? []) as RenderedCard[];
      setRenderedMap(new Map(cards.map((c) => [c.id, c])));
    },
    [origin],
  );

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/table-qr');
      await applyOverview(data as Overview);
    } catch {
      toast.error('Failed to load QR codes');
    } finally {
      setLoading(false);
    }
  }, [applyOverview]);

  useEffect(() => {
    let active = true;
    api
      .get('/table-qr')
      .then(async ({ data }) => {
        if (!active) return;
        await applyOverview(data as Overview);
      })
      .catch(() => {
        if (active) toast.error('Failed to load QR codes');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applyOverview]);

  const codes = useMemo(() => state?.codes ?? [], [state]);
  const site = state?.site ?? DEFAULT_ORDERING_SITE;

  const filteredCodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return codes.filter((code) => {
      if (filter === 'active' && !code.enabled) return false;
      if (filter === 'disabled' && code.enabled) return false;
      if (filter === 'table' && code.kind !== 'table') return false;
      if (filter === 'counter' && code.kind !== 'counter') return false;
      if (!q) return true;
      const label = code.kind === 'counter' ? 'counter restaurant menu' : `table ${code.label}`;
      return label.toLowerCase().includes(q) || code.token.toLowerCase().includes(q);
    });
  }, [codes, filter, search]);

  const stats = useMemo(() => {
    const active = codes.filter((c) => c.enabled).length;
    return { total: codes.length, active, disabled: codes.length - active };
  }, [codes]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleEnabled = async (code: TableQrCode) => {
    setBusyId(code.id);
    try {
      await api.put(`/table-qr/${code.id}/enabled`, { enabled: !code.enabled });
      await load();
      toast.success(code.enabled ? 'QR code disabled' : 'QR code enabled');
    } catch {
      toast.error('Could not update QR status');
    } finally {
      setBusyId(null);
    }
  };

  const rotateCode = async (target: string) => {
    setBusyId(target);
    try {
      await api.post('/table-qr/rotate', { target });
      await load();
      toast.success(target === 'all' ? 'All QR codes regenerated' : 'QR code regenerated');
    } catch {
      toast.error('Could not regenerate QR code');
    } finally {
      setBusyId(null);
    }
  };

  const saveLabel = async (code: TableQrCode) => {
    const trimmed = editLabel.trim();
    if (!trimmed || !code.table_id) {
      setEditingId(null);
      return;
    }
    setBusyId(code.id);
    try {
      await api.put(`/tables/${code.table_id}`, { number: trimmed });
      setEditingId(null);
      await load();
      toast.success('Table label updated');
    } catch {
      toast.error('Could not update table label');
    } finally {
      setBusyId(null);
    }
  };

  const copyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      toast.success('Menu link copied');
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    } catch {
      toast.error('Failed to copy link');
    }
  };

  const downloadPng = async (code: TableQrCode) => {
    const card = renderedMap.get(code.id);
    if (!card) return;
    setBusyId(code.id);
    try {
      const png = await cardToPng(card.svg);
      const name = code.kind === 'counter' ? 'restaurant-menu-qr' : `table-${code.label}-qr`;
      downloadBlob(png, `${safeFileName(name)}.png`);
    } catch {
      toast.error('Could not export PNG');
    } finally {
      setBusyId(null);
    }
  };

  const exportBulkPdf = async (format: 'card_a6' | 'sheet_a4') => {
    const targetIds =
      selectedIds.size > 0 ? Array.from(selectedIds) : filteredCodes.map((c) => c.id);
    const cards = targetIds
      .map((id) => renderedMap.get(id))
      .filter((c): c is RenderedCard => Boolean(c));
    if (cards.length === 0) {
      toast.error('No QR codes selected');
      return;
    }
    setBulkBusy(true);
    try {
      const html = buildCardsHtml(cards, format, state?.store_name || 'QR Codes');
      await exportHtmlDocumentAsPdf({
        html,
        filename: format === 'sheet_a4' ? 'table-qr-sheet.pdf' : 'table-qr-cards.pdf',
      });
    } catch {
      toast.error('Could not export PDF');
    } finally {
      setBulkBusy(false);
    }
  };

  const printSelected = async () => {
    const targetIds =
      selectedIds.size > 0 ? Array.from(selectedIds) : filteredCodes.map((c) => c.id);
    const cards = targetIds
      .map((id) => renderedMap.get(id))
      .filter((c): c is RenderedCard => Boolean(c));
    if (cards.length === 0) return;
    const html = buildCardsHtml(cards, 'sheet_a4', state?.store_name || 'QR Codes');
    const win = window.open('', '_blank', 'noopener,noreferrer');
    if (!win) {
      toast.error('Allow popups to print QR codes');
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  };

  const updateSiteMode = async (mode: 'order' | 'menu_only') => {
    try {
      await api.put('/table-qr/site', { mode });
      await load();
      toast.success(mode === 'order' ? 'Online ordering enabled' : 'Menu-only mode enabled');
    } catch {
      toast.error('Could not update ordering mode');
    }
  };

  const saveDesign = async () => {
    setBulkBusy(true);
    try {
      await api.put('/table-qr/design', designDraft);
      await load();
      setShowDesignPanel(false);
      toast.success('QR card design saved');
    } catch {
      toast.error('Could not save QR design');
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">QR Code Management</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Generate, customize, download, and print scannable QR menus for every table.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(`${origin}/menu`, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink className="me-1.5 size-4" />
            Preview Full Menu
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowDesignPanel((v) => !v)}
          >
            <Settings2 className="me-1.5 size-4" />
            Card Design
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={bulkBusy}
            onClick={() => void exportBulkPdf('sheet_a4')}
          >
            <Download className="me-1.5 size-4" />
            Export A4 Sheet
          </Button>
          <Button
            size="sm"
            className="bg-brand text-primary-foreground hover:bg-brand-hover"
            disabled={bulkBusy}
            onClick={() => void printSelected()}
          >
            <Printer className="me-1.5 size-4" />
            Print {selectedIds.size > 0 ? `(${selectedIds.size})` : 'All'}
          </Button>
        </div>
      </div>

      {/* Stats & Mode Bar */}
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">Total QR Codes</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{stats.total}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">Active Codes</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-brand">{stats.active}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">Disabled Codes</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-muted-foreground">
            {stats.disabled}
          </p>
        </div>
        <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 shadow-xs">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Customer Ordering</p>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {site.mode === 'order' ? 'Order & Cart Enabled' : 'View Menu Only'}
            </p>
          </div>
          <Toggle
            value={site.mode === 'order'}
            onChange={(checked) => void updateSiteMode(checked ? 'order' : 'menu_only')}
            label="Toggle customer ordering"
          />
        </div>
      </div>

      {/* Optional Design Editor */}
      {showDesignPanel && (
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-base font-bold text-foreground">Printed QR Card Design</h2>
            <button
              type="button"
              onClick={() => setShowDesignPanel(false)}
              className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Header Text</label>
              <input
                type="text"
                value={designDraft.header}
                onChange={(e) => setDesignDraft((d) => ({ ...d, header: e.target.value }))}
                placeholder="Scan to view menu"
                className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                Footer Text ({'{table_name}'})
              </label>
              <input
                type="text"
                value={designDraft.footer}
                onChange={(e) => setDesignDraft((d) => ({ ...d, footer: e.target.value }))}
                placeholder="{table_name}"
                className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Wi-Fi Note</label>
              <input
                type="text"
                value={designDraft.wifi}
                onChange={(e) => setDesignDraft((d) => ({ ...d, wifi: e.target.value }))}
                placeholder="Wi-Fi: Guest / Pass: 1234"
                className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowDesignPanel(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-brand text-primary-foreground hover:bg-brand-hover"
              disabled={bulkBusy}
              onClick={() => void saveDesign()}
            >
              Save Design
            </Button>
          </div>
        </div>
      )}

      {/* Search, Filters & Bulk Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by table name or token..."
            className="w-full rounded-xl border border-input bg-card py-2 pe-3 ps-9 text-sm focus:border-brand focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'active', 'disabled', 'table', 'counter'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => setFilter(kind)}
              className={cn(
                'rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition-colors',
                filter === kind
                  ? 'bg-brand text-primary-foreground'
                  : 'bg-card text-muted-foreground ring-1 ring-border hover:text-foreground',
              )}
            >
              {kind}
            </button>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setSelectedIds((prev) =>
                prev.size === filteredCodes.length
                  ? new Set()
                  : new Set(filteredCodes.map((c) => c.id)),
              )
            }
          >
            {selectedIds.size === filteredCodes.length && filteredCodes.length > 0
              ? 'Deselect All'
              : 'Select All'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busyId === 'all'}
            onClick={() => void rotateCode('all')}
          >
            <RefreshCw className={cn('me-1.5 size-3.5', busyId === 'all' && 'animate-spin')} />
            Regenerate All
          </Button>
        </div>
      </div>

      {/* QR Code Cards Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-8 animate-spin text-brand" />
        </div>
      ) : filteredCodes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-12 text-center">
          <QrCode className="mx-auto size-10 text-muted-foreground/60" />
          <p className="mt-3 text-sm font-semibold text-foreground">No QR codes match your filter</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Add tables in the Tables section to automatically generate table QR codes.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredCodes.map((code) => {
            const card = renderedMap.get(code.id);
            const url = qrUrlFor(code);
            const isSelected = selectedIds.has(code.id);
            const isBusy = busyId === code.id;
            const title =
              code.kind === 'counter' ? 'Restaurant / Counter Menu' : `Table ${code.label}`;

            return (
              <div
                key={code.id}
                className={cn(
                  'flex flex-col rounded-2xl border bg-card p-4 shadow-xs transition-all',
                  isSelected ? 'border-brand ring-2 ring-brand/20' : 'border-border',
                  !code.enabled && 'opacity-75',
                )}
              >
                {/* Card Top */}
                <div className="flex items-start justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(code.id)}
                      className="size-4 rounded border-input accent-brand"
                    />
                    {editingId === code.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className="w-24 rounded-lg border border-brand px-2 py-0.5 text-sm font-semibold"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => void saveLabel(code)}
                          className="rounded p-1 text-brand hover:bg-brand-light"
                        >
                          <Check className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-sm font-bold text-foreground">{title}</span>
                        {code.table_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(code.id);
                              setEditLabel(code.label);
                            }}
                            aria-label="Edit table label"
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Pencil className="size-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </label>

                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                      code.enabled
                        ? 'bg-brand-light text-brand'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {code.enabled ? 'Active' : 'Disabled'}
                  </span>
                </div>

                {/* QR SVG Preview */}
                <div className="my-4 flex items-center justify-center rounded-xl bg-background p-3 border border-border/50">
                  {card ? (
                    <div
                      className="w-36 overflow-hidden rounded-lg"
                      // SVG is generated server-side by renderCardSvg with XML escaping.
                      dangerouslySetInnerHTML={{ __html: card.svg }}
                    />
                  ) : (
                    <QrCode className="size-24 text-muted-foreground/40" />
                  )}
                </div>

                {/* Actions */}
                <div className="mt-auto space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">Enabled</span>
                    <Toggle
                      value={code.enabled}
                      disabled={isBusy}
                      onChange={() => void toggleEnabled(code)}
                      label={`Toggle ${title}`}
                    />
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      title="Open customer menu"
                      onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
                    >
                      <ExternalLink className="size-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="Copy QR link"
                      onClick={() => void copyLink(code.id, url)}
                    >
                      {copiedId === code.id ? (
                        <Check className="size-3.5 text-brand" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="Download PNG"
                      disabled={isBusy}
                      onClick={() => void downloadPng(code)}
                    >
                      <Download className="size-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="Regenerate token"
                      disabled={isBusy}
                      onClick={() => void rotateCode(code.id)}
                    >
                      <RefreshCw className={cn('size-3.5', isBusy && 'animate-spin')} />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
