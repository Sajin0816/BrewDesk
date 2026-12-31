'use client';

import { useMemo, useState } from 'react';
import {
  Bell,
  Coffee,
  Cookie,
  CupSoda,
  Flame,
  Heart,
  LayoutGrid,
  List,
  Menu as MenuIcon,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { APP_BRANDING, type CafeBranding } from '@shared/branding';
import { cn } from '@/lib/utils';
import {
  formatMenuMoney,
  productImageUrl,
  type PublicCartItem,
  type PublicMenuCategory,
  type PublicMenuData,
  type PublicMenuProduct,
  type PublicTableContext,
} from './types';

function categoryIcon(name: string) {
  const lower = name.toLowerCase();
  if (/drink|beverage|juice|soda|smoothie|tea/.test(lower)) return CupSoda;
  if (/coffee|espresso|latte|cafe/.test(lower)) return Coffee;
  if (/dessert|cake|sweet|pastry|ice/.test(lower)) return Cookie;
  if (/spicy|grill|bbq|hot|burger|rice/.test(lower)) return Flame;
  return UtensilsCrossed;
}

interface CustomerMenuScreenProps {
  menu: PublicMenuData;
  table: PublicTableContext | null;
  cafe?: {
    slug: string;
    name: string;
    description: string | null;
    branding: CafeBranding | null;
  } | null;
  cart: PublicCartItem[];
  favourites: Set<string>;
  onToggleFavourite: (productId: string) => void;
  onSelectProduct: (product: PublicMenuProduct) => void;
  onQuickAdd: (product: PublicMenuProduct) => void;
  onOpenCart: () => void;
  onAssist?: (kind: 'call_waiter' | 'request_bill') => void;
  assistBusy?: boolean;
}

export function CustomerMenuScreen({
  menu,
  table,
  cafe,
  cart,
  favourites,
  onToggleFavourite,
  onSelectProduct,
  onQuickAdd,
  onOpenCart,
  onAssist,
  assistBusy = false,
}: CustomerMenuScreenProps) {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [onlyFavourites, setOnlyFavourites] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const { store, categories, products } = menu;
  const isOrderMode = store.ordering.mode === 'order';
  const restaurantName = cafe?.name || store.name || APP_BRANDING.appName;
  const branding = cafe?.branding ?? null;
  const welcomeText = branding?.welcome_message || APP_BRANDING.welcomeMessage;

  const brandVars = branding
    ? ({
        '--flo-accent-solid': branding.primary_color,
        '--flo-accent-hover': branding.secondary_color,
        '--flo-accent-tint': `color-mix(in srgb, ${branding.accent_color} 12%, white)`,
        '--background': branding.background_color,
        '--foreground': branding.text_color,
      } as React.CSSProperties)
    : undefined;

  const topCategories = useMemo(
    () => categories.filter((c) => !c.parent_id),
    [categories],
  );

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => {
      if (activeCategory !== 'all' && product.category_id !== activeCategory) return false;
      if (onlyFavourites && !favourites.has(product.id)) return false;
      if (!query) return true;
      return (
        product.name.toLowerCase().includes(query) ||
        (product.description ?? '').toLowerCase().includes(query)
      );
    });
  }, [products, activeCategory, onlyFavourites, favourites, search]);

  const cartStats = useMemo(() => {
    let count = 0;
    let total = 0;
    const byProduct = new Map<string, number>();
    for (const item of cart) {
      count += item.quantity;
      const unit =
        (item.variant ? item.variant.price : item.product.price) +
        item.addons.reduce((s, a) => s + a.price * a.quantity, 0);
      total += unit * item.quantity;
      byProduct.set(item.product.id, (byProduct.get(item.product.id) ?? 0) + item.quantity);
    }
    return { count, total, byProduct };
  }, [cart]);

  return (
    <div style={brandVars} className="min-h-screen bg-background text-foreground pb-28">
      <div className="mx-auto max-w-5xl px-4 pt-5 sm:px-6">
        {branding?.cover_image_url && (
          <div className="mb-4 h-36 w-full overflow-hidden rounded-2xl bg-muted sm:h-44">
            <img
              src={branding.cover_image_url}
              alt={restaurantName}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          </div>
        )}
        {/* Top Header */}
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            {branding?.logo_url && (
              <img
                src={branding.logo_url}
                alt={restaurantName}
                width={48}
                height={48}
                decoding="async"
                className="size-12 shrink-0 rounded-xl border border-border object-cover shadow-xs"
              />
            )}
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{welcomeText}</p>
              <h1 className="truncate text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                {restaurantName}
              </h1>
              {cafe?.description && (
                <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                  {cafe.description}
                </p>
              )}
              {table && (
                <div className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-brand">
                  <Bell className="size-3.5" />
                  <span>
                    {table.kind === 'counter' ? 'Counter Order' : `Table ${table.label}`}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu options"
            className="touch-target rounded-full bg-brand-light text-brand transition-transform hover:scale-105 active:scale-95"
          >
            <MenuIcon className="size-5" />
          </button>
        </header>

        {/* Search Bar */}
        <div className="mt-5 flex items-center gap-2 rounded-2xl bg-muted/60 px-3.5 py-2.5 ring-1 ring-border/50 focus-within:ring-brand">
          <Search className="size-4 shrink-0 text-brand" />
          <input
            id="menu-dish-search"
            name="dish-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search for a dish..."
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="rounded-full p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOnlyFavourites((v) => !v)}
            aria-pressed={onlyFavourites}
            aria-label="Filter favourites"
            className={cn(
              'rounded-lg p-1.5 transition-colors',
              onlyFavourites ? 'bg-brand text-primary-foreground' : 'text-brand hover:bg-brand-light',
            )}
          >
            <SlidersHorizontal className="size-4" />
          </button>
        </div>

        {/* Categories */}
        <section className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-foreground">Categories</h2>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
              aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
              className="rounded-lg p-1.5 text-brand transition-colors hover:bg-brand-light"
            >
              {viewMode === 'grid' ? (
                <LayoutGrid className="size-4" />
              ) : (
                <List className="size-4" />
              )}
            </button>
          </div>

          <div className="mt-3 flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            <CategoryPill
              label="All"
              active={activeCategory === 'all'}
              onClick={() => setActiveCategory('all')}
              icon={UtensilsCrossed}
            />
            {topCategories.map((category: PublicMenuCategory) => (
              <CategoryPill
                key={category.id}
                label={category.name}
                active={activeCategory === category.id}
                onClick={() => setActiveCategory(category.id)}
                icon={categoryIcon(category.name)}
              />
            ))}
          </div>
        </section>

        {/* Product Grid / List */}
        <section className="mt-5">
          {filteredProducts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
              <UtensilsCrossed className="mx-auto size-8 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-medium text-foreground">No dishes found</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try clearing your search or switching categories.
              </p>
            </div>
          ) : (
            <div
              className={cn(
                viewMode === 'grid'
                  ? 'grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4'
                  : 'grid grid-cols-1 gap-3 sm:grid-cols-2',
              )}
            >
              {filteredProducts.map((product) => {
                const inCartQty = cartStats.byProduct.get(product.id) ?? 0;
                const isFav = favourites.has(product.id);
                return (
                  <article
                    key={product.id}
                    onClick={() => onSelectProduct(product)}
                    className={cn(
                      'group cursor-pointer rounded-2xl border border-border/60 bg-card p-2.5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md',
                      viewMode === 'list' && 'flex items-center gap-3',
                      !product.available && 'opacity-70',
                    )}
                  >
                    <div
                      className={cn(
                        'relative overflow-hidden rounded-xl bg-muted/40',
                        viewMode === 'grid' ? 'aspect-square w-full' : 'size-24 shrink-0',
                      )}
                    >
                      {product.has_image ? (
                        <img
                          src={productImageUrl(product.id, product.image_version)}
                          alt={product.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-brand-light/60 text-brand/50">
                          <UtensilsCrossed className="size-8" />
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavourite(product.id);
                        }}
                        aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
                        className="absolute end-2 top-2 flex size-7 items-center justify-center rounded-full bg-card/90 shadow-sm backdrop-blur-sm transition-transform hover:scale-110"
                      >
                        <Heart
                          className={cn(
                            'size-3.5',
                            isFav ? 'fill-brand text-brand' : 'text-muted-foreground',
                          )}
                        />
                      </button>

                      {!product.available && (
                        <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
                          <span className="rounded-full bg-foreground px-2.5 py-0.5 text-[11px] font-semibold text-background">
                            Sold out
                          </span>
                        </div>
                      )}
                    </div>

                    <div className={cn('flex min-w-0 flex-1 flex-col', viewMode === 'grid' && 'mt-2.5')}>
                      <h3 className="truncate text-sm font-bold text-foreground">
                        {product.name}
                      </h3>
                      <p className="mt-0.5 line-clamp-2 min-h-[2rem] text-xs text-muted-foreground">
                        {product.description || 'Freshly prepared to order.'}
                      </p>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-sm font-bold tabular-nums text-foreground">
                          {formatMenuMoney(product.price, store.currency, store.fraction_digits)}
                        </span>

                        {isOrderMode && product.available && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickAdd(product);
                            }}
                            aria-label={`Add ${product.name} to order`}
                            className="flex size-8 items-center justify-center rounded-full bg-brand text-primary-foreground shadow-sm transition-transform hover:scale-105 hover:bg-brand-hover active:scale-95"
                          >
                            {inCartQty > 0 ? (
                              <span className="text-xs font-bold tabular-nums">{inCartQty}</span>
                            ) : (
                              <Plus className="size-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {branding?.show_powered_by_brewdesk && (
          <footer className="mt-10 border-t border-border/50 pt-4 text-center text-xs text-muted-foreground">
            Powered by <span className="font-semibold text-foreground">{APP_BRANDING.appName}</span>
          </footer>
        )}
      </div>

      {/* Floating Cart Bar */}
      {isOrderMode && cartStats.count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border/60 bg-card/95 px-4 py-3 backdrop-blur-md">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                {cartStats.count} {cartStats.count === 1 ? 'item' : 'items'} in order
              </p>
              <p className="text-base font-bold tabular-nums text-brand">
                {formatMenuMoney(cartStats.total, store.currency, store.fraction_digits)}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCart}
              className="touch-target gap-2 rounded-full bg-brand px-6 text-sm font-semibold text-primary-foreground shadow-md transition-colors hover:bg-brand-hover"
            >
              <ShoppingBag className="size-4" />
              <span>View Order</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Actions Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="flex h-full w-72 flex-col bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div>
                <p className="text-xs text-muted-foreground">{APP_BRANDING.welcomeMessage}</p>
                <p className="font-bold text-foreground">{restaurantName}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="touch-target rounded-full hover:bg-muted"
                aria-label="Close menu"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {table && store.ordering.call_waiter && onAssist && (
                <button
                  type="button"
                  disabled={assistBusy}
                  onClick={() => {
                    onAssist('call_waiter');
                    setDrawerOpen(false);
                  }}
                  className="touch-target justify-start gap-3 rounded-xl border border-border px-4 text-sm font-medium text-foreground hover:bg-brand-light hover:text-brand"
                >
                  <Bell className="size-4 text-brand" />
                  <span>Call Waiter</span>
                </button>
              )}

              {table && store.ordering.request_bill && onAssist && (
                <button
                  type="button"
                  disabled={assistBusy}
                  onClick={() => {
                    onAssist('request_bill');
                    setDrawerOpen(false);
                  }}
                  className="touch-target justify-start gap-3 rounded-xl border border-border px-4 text-sm font-medium text-foreground hover:bg-brand-light hover:text-brand"
                >
                  <Receipt className="size-4 text-brand" />
                  <span>Request Bill</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setOnlyFavourites((v) => !v);
                  setDrawerOpen(false);
                }}
                className="touch-target justify-start gap-3 rounded-xl border border-border px-4 text-sm font-medium text-foreground hover:bg-brand-light hover:text-brand"
              >
                <Heart className={cn('size-4', onlyFavourites ? 'fill-brand text-brand' : 'text-brand')} />
                <span>{onlyFavourites ? 'Show All Dishes' : 'Favourites Only'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CategoryPill({
  label,
  active,
  onClick,
  icon: Icon,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: typeof UtensilsCrossed;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors',
        active
          ? 'border-brand bg-brand-light text-brand shadow-xs'
          : 'border-border/70 bg-card text-foreground hover:border-brand/40 hover:bg-brand-light/50',
      )}
    >
      <Icon className={cn('size-3.5', active ? 'text-brand' : 'text-muted-foreground')} />
      <span>{label}</span>
    </button>
  );
}
