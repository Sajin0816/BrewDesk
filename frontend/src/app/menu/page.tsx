'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { Loader2, QrCode } from 'lucide-react';
import toast from 'react-hot-toast';
import { DEFAULT_CAFE_BRANDING, type CafeBranding } from '@shared/branding';
import { CustomerMenuScreen } from '@/components/menu/CustomerMenuScreen';
import { FoodDetailSheet } from '@/components/menu/FoodDetailSheet';
import { CartCheckoutSheet } from '@/components/menu/CartCheckoutSheet';
import type {
  CartAddonSelection,
  PublicCartItem,
  PublicMenuData,
  PublicMenuProduct,
  PublicMenuVariant,
  PublicTableContext,
} from '@/components/menu/types';

function makeCartKey(
  productId: string,
  variantId: string | null,
  addons: CartAddonSelection[],
  notes: string,
): string {
  const addonPart = addons
    .map((a) => `${a.id}:${a.quantity}`)
    .sort()
    .join(',');
  return `${productId}|${variantId ?? ''}|${addonPart}|${notes}`;
}

function QrMenuContent() {
  const pathname = usePathname() || '';
  const searchParams = useSearchParams();
  const token = searchParams.get('t')?.trim() ?? '';

  // Support /menu/{cafe-slug}, /menu/{cafe-slug}/table/{table-id}, and /c/{cafe-slug}/menu(/table/{table-id})
  const pathParts = pathname.replace(/^\/+|\/+$/g, '').split('/');
  const isCMenu = pathParts[0] === 'c' && pathParts[2] === 'menu';
  const pathSlug = isCMenu
    ? decodeURIComponent(pathParts[1] || '')
    : pathParts[0] === 'menu' && pathParts[1]
      ? decodeURIComponent(pathParts[1])
      : '';
  const pathTable = isCMenu
    ? pathParts[3] === 'table' && pathParts[4]
      ? decodeURIComponent(pathParts[4])
      : ''
    : pathParts[0] === 'menu' && pathParts[2] === 'table' && pathParts[3]
      ? decodeURIComponent(pathParts[3])
      : '';
  const slug = (searchParams.get('slug')?.trim() || pathSlug).toLowerCase();
  const tableParam = searchParams.get('table')?.trim() || pathTable;

  const [menu, setMenu] = useState<PublicMenuData | null>(null);
  const [cafe, setCafe] = useState<{
    slug: string;
    name: string;
    description: string | null;
    branding: CafeBranding | null;
  } | null>(null);
  const [table, setTable] = useState<PublicTableContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedProduct, setSelectedProduct] = useState<PublicMenuProduct | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState<PublicCartItem[]>([]);
  const [favourites, setFavourites] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set();
    try {
      const saved = localStorage.getItem('menuqr:favourites');
      return saved ? new Set(JSON.parse(saved) as string[]) : new Set();
    } catch {
      return new Set();
    }
  });
  const [assistBusy, setAssistBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (token) params.set('t', token);
    if (slug) params.set('slug', slug);
    if (tableParam) params.set('table', tableParam);
    const qs = params.toString();
    const url = qs ? `/api/public/menu?${qs}` : '/api/public/menu';
    fetch(url)
      .then(async (res) => {
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setError(data?.error || 'This menu is currently unavailable.');
          return;
        }
        setError(null);
        setMenu(data.menu as PublicMenuData);
        setCafe(data.cafe ?? null);
        setTable((data.table as PublicTableContext | null) ?? null);
      })
      .catch(() => {
        if (active) setError('Could not load the menu. Please check your connection.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, slug, tableParam]);

  const toggleFavourite = useCallback((productId: string) => {
    setFavourites((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      try {
        localStorage.setItem('menuqr:favourites', JSON.stringify(Array.from(next)));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const addToCart = useCallback(
    (entry: {
      product: PublicMenuProduct;
      variant: PublicMenuVariant | null;
      addons: CartAddonSelection[];
      quantity: number;
      specialInstructions: string;
    }) => {
      const key = makeCartKey(
        entry.product.id,
        entry.variant?.id ?? null,
        entry.addons,
        entry.specialInstructions,
      );
      setCart((prev) => {
        const existing = prev.find((i) => i.key === key);
        if (existing) {
          return prev.map((i) =>
            i.key === key ? { ...i, quantity: Math.min(99, i.quantity + entry.quantity) } : i,
          );
        }
        return [...prev, { ...entry, key }];
      });
      setSelectedProduct(null);
      toast.success(`${entry.product.name} added to order`);
    },
    [],
  );

  const handleQuickAdd = useCallback(
    (product: PublicMenuProduct) => {
      if (product.variants.length > 0 || product.addon_group_ids.length > 0) {
        setSelectedProduct(product);
        return;
      }
      addToCart({
        product,
        variant: null,
        addons: [],
        quantity: 1,
        specialInstructions: '',
      });
    },
    [addToCart],
  );

  const updateCartQty = useCallback((key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.key === key ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item,
        )
        .filter((item) => item.quantity > 0),
    );
  }, []);

  const removeCartItem = useCallback((key: string) => {
    setCart((prev) => prev.filter((item) => item.key !== key));
  }, []);

  const handleAssist = useCallback(
    async (kind: 'call_waiter' | 'request_bill') => {
      if (!token || assistBusy) return;
      setAssistBusy(true);
      try {
        const res = await fetch('/api/public/menu/assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, kind }),
        });
        if (!res.ok) {
          const data = await res.json();
          toast.error(data?.error || 'Could not send request');
          return;
        }
        toast.success(kind === 'call_waiter' ? 'Waiter has been notified' : 'Bill requested');
      } catch {
        toast.error('Could not reach the restaurant');
      } finally {
        setAssistBusy(false);
      }
    },
    [token, assistBusy],
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-8 animate-spin text-brand" />
      </div>
    );
  }

  if (error || !menu) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-brand-light text-brand">
          <QrCode className="size-8" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-foreground">Menu Unavailable</h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          {error || 'This QR code is inactive or could not be loaded.'}
        </p>
      </div>
    );
  }

  const branding = cafe?.branding ?? null;
  const menuThemeVars: React.CSSProperties = {
    '--flo-accent-solid': branding?.primary_color || DEFAULT_CAFE_BRANDING.primary_color,
    '--flo-accent-hover': branding?.secondary_color || DEFAULT_CAFE_BRANDING.secondary_color,
    '--flo-accent-tint': `color-mix(in srgb, ${branding?.accent_color || DEFAULT_CAFE_BRANDING.accent_color} 12%, white)`,
    '--background': branding?.background_color || DEFAULT_CAFE_BRANDING.background_color,
    '--foreground': branding?.text_color || DEFAULT_CAFE_BRANDING.text_color,
    '--card': 'rgb(255 255 255)',
    '--card-foreground': branding?.text_color || DEFAULT_CAFE_BRANDING.text_color,
    '--popover': 'rgb(255 255 255)',
    '--popover-foreground': branding?.text_color || DEFAULT_CAFE_BRANDING.text_color,
    '--muted': 'rgb(245 242 239)',
    '--muted-foreground': 'rgb(107 101 101)',
    '--border': 'rgb(232 226 220)',
    '--input': 'rgb(232 226 220)',
    '--primary-foreground': 'rgb(255 255 255)',
  } as React.CSSProperties;

  return (
    <div style={menuThemeVars} className="min-h-screen bg-background text-foreground">
      <CustomerMenuScreen
        menu={menu}
        table={table}
        cafe={cafe}
        cart={cart}
        favourites={favourites}
        onToggleFavourite={toggleFavourite}
        onSelectProduct={setSelectedProduct}
        onQuickAdd={handleQuickAdd}
        onOpenCart={() => setCartOpen(true)}
        onAssist={token ? handleAssist : undefined}
        assistBusy={assistBusy}
      />

      {selectedProduct && (
        <FoodDetailSheet
          product={selectedProduct}
          addonGroups={menu.addon_groups}
          store={menu.store}
          isFavourite={favourites.has(selectedProduct.id)}
          onToggleFavourite={() => toggleFavourite(selectedProduct.id)}
          onClose={() => setSelectedProduct(null)}
          onAddToCart={addToCart}
        />
      )}

      {cartOpen && (
        <CartCheckoutSheet
          cart={cart}
          store={menu.store}
          table={table}
          token={token}
          slug={cafe?.slug || slug}
          onUpdateQuantity={updateCartQty}
          onRemoveItem={removeCartItem}
          onClearCart={() => setCart([])}
          onClose={() => setCartOpen(false)}
        />
      )}
    </div>
  );
}

export default function PublicMenuPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loader2 className="size-8 animate-spin text-brand" />
        </div>
      }
    >
      <QrMenuContent />
    </Suspense>
  );
}
