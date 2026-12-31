export interface PublicMenuStore {
  name: string;
  currency: string;
  fraction_digits: number;
  timezone: string;
  language: string;
  ordering: {
    mode: 'order' | 'menu_only';
    pay_note: string;
    call_waiter: boolean;
    request_bill: boolean;
    ask_name: boolean;
    ask_phone: boolean;
    counter: boolean;
  };
  payments: {
    pay_now: boolean;
    provider_id: string | null;
    manual_methods: { id: string; name: string; instructions: string | null }[];
  };
}

export interface PublicMenuCategory {
  id: string;
  name: string;
  description: string | null;
  parent_id: string | null;
  sort_order: number;
}

export interface PublicMenuVariant {
  id: string;
  name: string;
  price: number;
  available: boolean;
}

export interface PublicMenuProduct {
  id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  price: number;
  tags: string[];
  dietary_tags: string[];
  available: boolean;
  has_image: boolean;
  image_version: string | null;
  variants: PublicMenuVariant[];
  addon_group_ids: string[];
  sort_order: number;
}

export interface PublicMenuAddon {
  id: string;
  name: string;
  price: number;
  available: boolean;
  max_quantity: number | null;
}

export interface PublicMenuAddonGroup {
  id: string;
  name: string;
  required: boolean;
  min_selection: number;
  max_selection: number | null;
  allow_multiple_quantities: boolean;
  addons: PublicMenuAddon[];
}

export interface PublicMenuData {
  store: PublicMenuStore;
  categories: PublicMenuCategory[];
  products: PublicMenuProduct[];
  addon_groups: PublicMenuAddonGroup[];
}

export interface PublicTableContext {
  id: string | null;
  label: string;
  kind: 'table' | 'counter';
}

export interface CartAddonSelection {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export interface PublicCartItem {
  key: string;
  product: PublicMenuProduct;
  variant: PublicMenuVariant | null;
  addons: CartAddonSelection[];
  quantity: number;
  specialInstructions: string;
}

export interface PublicQuoteResponse {
  currency: string;
  fraction_digits: number;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  promo: { code: string; discount: number; label: string } | null;
  promo_error: string | null;
}

export function formatMenuMoney(
  amount: number,
  currency: string,
  fractionDigits = 2,
): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
  } catch {
    return `${currency || '$'}${amount.toFixed(fractionDigits)}`;
  }
}

export function productImageUrl(productId: string, version: string | null): string {
  const base = `/api/public/menu/image/${encodeURIComponent(productId)}`;
  return version ? `${base}?v=${encodeURIComponent(version)}` : base;
}

export function cartItemUnitPrice(item: PublicCartItem): number {
  const base = item.variant ? item.variant.price : item.product.price;
  const addonsSum = item.addons.reduce((sum, a) => sum + a.price * a.quantity, 0);
  return base + addonsSum;
}
