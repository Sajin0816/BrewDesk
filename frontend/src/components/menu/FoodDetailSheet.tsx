'use client';

import { useMemo, useState } from 'react';
import {
  BadgeCheck,
  ChevronLeft,
  Heart,
  Minus,
  Plus,
  UtensilsCrossed,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatMenuMoney,
  productImageUrl,
  type CartAddonSelection,
  type PublicMenuAddonGroup,
  type PublicMenuProduct,
  type PublicMenuStore,
  type PublicMenuVariant,
} from './types';

interface FoodDetailSheetProps {
  product: PublicMenuProduct;
  addonGroups: PublicMenuAddonGroup[];
  store: PublicMenuStore;
  isFavourite: boolean;
  onToggleFavourite: () => void;
  onClose: () => void;
  onAddToCart: (item: {
    product: PublicMenuProduct;
    variant: PublicMenuVariant | null;
    addons: CartAddonSelection[];
    quantity: number;
    specialInstructions: string;
  }) => void;
}

export function FoodDetailSheet({
  product,
  addonGroups,
  store,
  isFavourite,
  onToggleFavourite,
  onClose,
  onAddToCart,
}: FoodDetailSheetProps) {
  const availableVariants = useMemo(
    () => product.variants.filter((v) => v.available),
    [product.variants],
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    availableVariants[0]?.id ?? null,
  );
  const [addonCounts, setAddonCounts] = useState<Record<string, number>>({});
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');

  const productGroups = useMemo(() => {
    const allowed = new Set(product.addon_group_ids);
    return addonGroups.filter((group) => allowed.has(group.id) && group.addons.length > 0);
  }, [addonGroups, product.addon_group_ids]);

  const selectedVariant = useMemo(
    () => availableVariants.find((v) => v.id === selectedVariantId) ?? null,
    [availableVariants, selectedVariantId],
  );

  const unitPrice = useMemo(() => {
    const base = selectedVariant ? selectedVariant.price : product.price;
    let addonsTotal = 0;
    for (const group of productGroups) {
      for (const addon of group.addons) {
        const count = addonCounts[addon.id] ?? 0;
        if (count > 0) addonsTotal += addon.price * count;
      }
    }
    return base + addonsTotal;
  }, [selectedVariant, product.price, productGroups, addonCounts]);

  const validationError = useMemo(() => {
    for (const group of productGroups) {
      const totalSelected = group.addons.reduce(
        (sum, addon) => sum + (addonCounts[addon.id] ?? 0),
        0,
      );
      if (group.required && totalSelected < Math.max(1, group.min_selection)) {
        return `Please select at least ${Math.max(1, group.min_selection)} option(s) for ${group.name}`;
      }
      if (!group.required && group.min_selection > 0 && totalSelected > 0 && totalSelected < group.min_selection) {
        return `Select at least ${group.min_selection} option(s) for ${group.name}`;
      }
    }
    return null;
  }, [productGroups, addonCounts]);

  const updateAddonCount = (group: PublicMenuAddonGroup, addonId: string, delta: number) => {
    setAddonCounts((prev) => {
      const current = prev[addonId] ?? 0;
      const nextVal = Math.max(0, current + delta);
      if (delta > 0) {
        const addon = group.addons.find((a) => a.id === addonId);
        if (!addon || !addon.available) return prev;
        if (!group.allow_multiple_quantities && nextVal > 1) return prev;
        if (addon.max_quantity !== null && nextVal > addon.max_quantity) return prev;
        const groupTotal = group.addons.reduce(
          (sum, entry) => sum + (prev[entry.id] ?? 0),
          0,
        );
        if (group.max_selection !== null && groupTotal >= group.max_selection) return prev;
      }
      const next = { ...prev };
      if (nextVal === 0) delete next[addonId];
      else next[addonId] = nextVal;
      return next;
    });
  };

  const handleConfirm = () => {
    if (!product.available || validationError) return;
    const selectedAddons: CartAddonSelection[] = [];
    for (const group of productGroups) {
      for (const addon of group.addons) {
        const qty = addonCounts[addon.id] ?? 0;
        if (qty > 0) {
          selectedAddons.push({
            id: addon.id,
            name: addon.name,
            price: addon.price,
            quantity: qty,
          });
        }
      }
    }
    onAddToCart({
      product,
      variant: selectedVariant,
      addons: selectedAddons,
      quantity,
      specialInstructions: notes.trim(),
    });
  };

  const isOrderMode = store.ordering.mode === 'order';

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background sm:items-center sm:justify-center sm:bg-black/50 sm:p-4">
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-card sm:h-[90vh] sm:max-w-lg sm:rounded-3xl sm:shadow-2xl">
        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto pb-28">
          {/* Hero Image */}
          <div className="relative h-64 w-full bg-muted/50 sm:h-72">
            {product.has_image ? (
              <img
                src={productImageUrl(product.id, product.image_version)}
                alt={product.name}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-brand-light text-brand/50">
                <UtensilsCrossed className="size-14" />
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Back to menu"
              className="touch-target absolute start-4 top-4 rounded-full bg-card/95 text-foreground shadow-md backdrop-blur-sm transition-transform hover:scale-105"
            >
              <ChevronLeft className="size-5 rtl-flip" />
            </button>

            <button
              type="button"
              onClick={onToggleFavourite}
              aria-label={isFavourite ? 'Remove from favourites' : 'Add to favourites'}
              className="touch-target absolute end-4 top-4 rounded-full bg-card/95 text-foreground shadow-md backdrop-blur-sm transition-transform hover:scale-105"
            >
              <Heart
                className={cn('size-5', isFavourite ? 'fill-brand text-brand' : 'text-muted-foreground')}
              />
            </button>
          </div>

          {/* Rounded Content Sheet */}
          <div className="relative -mt-6 rounded-t-3xl bg-card px-5 pt-6">
            <div className="text-center">
              <div className="inline-flex items-center justify-center gap-1.5">
                <h2 className="text-xl font-bold text-foreground">{product.name}</h2>
                <BadgeCheck className="size-5 shrink-0 text-brand" />
              </div>
              {product.dietary_tags.length > 0 && (
                <div className="mt-1.5 flex flex-wrap justify-center gap-1.5">
                  {product.dietary_tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-brand-light px-2.5 py-0.5 text-[11px] font-medium text-brand"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-b border-border/60 pb-3">
              <span className="text-xs font-medium text-muted-foreground">
                {product.available ? 'Available now' : 'Currently sold out'}
              </span>
              <span className="text-xl font-bold tabular-nums text-brand">
                {formatMenuMoney(
                  selectedVariant ? selectedVariant.price : product.price,
                  store.currency,
                  store.fraction_digits,
                )}
              </span>
            </div>

            {product.description && (
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {product.description}
              </p>
            )}

            {/* Variants */}
            {availableVariants.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-bold text-foreground">Size / Option</h3>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {availableVariants.map((variant) => {
                    const active = variant.id === selectedVariant?.id;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => setSelectedVariantId(variant.id)}
                        className={cn(
                          'rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors',
                          active
                            ? 'border-brand bg-brand-light text-brand'
                            : 'border-border bg-background text-foreground hover:border-brand/50',
                        )}
                      >
                        <span>{variant.name}</span>
                        <span className="ms-1.5 tabular-nums text-muted-foreground">
                          {formatMenuMoney(variant.price, store.currency, store.fraction_digits)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Add-ons */}
            {productGroups.map((group) => (
              <div key={group.id} className="mt-5">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-sm font-bold text-foreground">{group.name}</h3>
                  <span className="text-xs text-muted-foreground">
                    {group.required
                      ? `Required${group.max_selection ? ` (max ${group.max_selection})` : ''}`
                      : group.max_selection
                        ? `Optional (up to ${group.max_selection})`
                        : 'Optional'}
                  </span>
                </div>

                <div className="mt-2.5 divide-y divide-border/50 rounded-2xl border border-border/60 bg-background/60 px-3.5">
                  {group.addons.map((addon) => {
                    const count = addonCounts[addon.id] ?? 0;
                    return (
                      <div
                        key={addon.id}
                        className={cn(
                          'flex items-center justify-between gap-3 py-3',
                          !addon.available && 'opacity-50',
                        )}
                      >
                        <div className="min-w-0">
                          <span className="text-sm font-medium text-foreground">
                            {addon.name}
                          </span>
                          {addon.price > 0 && (
                            <span className="ms-1.5 text-xs tabular-nums text-muted-foreground">
                              (+{formatMenuMoney(addon.price, store.currency, store.fraction_digits)})
                            </span>
                          )}
                        </div>

                        {isOrderMode && addon.available && (
                          <div className="flex items-center gap-2.5">
                            {count > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => updateAddonCount(group, addon.id, -1)}
                                  aria-label={`Decrease ${addon.name}`}
                                  className="flex size-7 items-center justify-center rounded-full bg-brand text-primary-foreground transition-transform hover:scale-105"
                                >
                                  <Minus className="size-3.5" />
                                </button>
                                <span className="w-4 text-center text-sm font-semibold tabular-nums">
                                  {count}
                                </span>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => updateAddonCount(group, addon.id, 1)}
                              aria-label={`Add ${addon.name}`}
                              className="flex size-7 items-center justify-center rounded-full bg-brand text-primary-foreground transition-transform hover:scale-105"
                            >
                              <Plus className="size-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Special Instructions */}
            {isOrderMode && (
              <div className="mt-5">
                <h3 className="text-sm font-bold text-foreground">Notes</h3>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={250}
                  placeholder="Add special instructions (e.g., no onions, extra sauce)..."
                  className="mt-2 w-full resize-none rounded-xl border border-border/70 bg-background px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
                />
              </div>
            )}

            {validationError && (
              <p className="mt-3 text-xs font-medium text-destructive">{validationError}</p>
            )}
          </div>
        </div>

        {/* Sticky Bottom Bar */}
        {isOrderMode && (
          <div className="absolute inset-x-0 bottom-0 border-t border-border/60 bg-card/95 px-5 py-3.5 backdrop-blur-md">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">Total:</p>
                <p className="text-lg font-bold tabular-nums text-brand">
                  {formatMenuMoney(unitPrice * quantity, store.currency, store.fraction_digits)}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-full border border-border bg-background px-2 py-1">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="flex size-7 items-center justify-center rounded-full text-foreground hover:bg-muted"
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <span className="w-5 text-center text-sm font-bold tabular-nums">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(99, q + 1))}
                    aria-label="Increase quantity"
                    className="flex size-7 items-center justify-center rounded-full text-foreground hover:bg-muted"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!product.available || Boolean(validationError)}
                  onClick={handleConfirm}
                  className="touch-target rounded-full border border-brand bg-brand px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Add to orders
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
