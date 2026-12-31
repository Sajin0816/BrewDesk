import api from '@/lib/api';
import type { AddonGroup, Category, Product } from '@/lib/types';

export interface CatalogPageResult {
  products: Product[];
  categories: Category[];
  addonGroups?: AddonGroup[];
  pagination?: {
    total: number;
    total_pages: number;
    has_more: boolean;
  };
}

export async function fetchProductsCatalog(args: {
  page: number;
  search: string;
  canManageAddons: boolean;
  signal?: AbortSignal;
}): Promise<CatalogPageResult> {
  const params: Record<string, string | number | boolean> = {
    include_inactive_variants: true,
    page: args.page,
    per_page: 50,
  };
  const trimmed = args.search.trim();
  if (trimmed) params.search = trimmed;

  const requests: Promise<{ data: Record<string, unknown> }>[] = [
    api.get('/products', { params, signal: args.signal }),
    api.get('/categories', { signal: args.signal }),
  ];
  if (args.canManageAddons) {
    requests.push(api.get('/addon-groups', { signal: args.signal }));
  }

  const [prodRes, catRes, agRes] = await Promise.all(requests);
  const pg = prodRes.data.pagination as
    | { total?: number; total_pages?: number; has_more?: boolean }
    | undefined;

  return {
    products: (prodRes.data.products as Product[]) || [],
    categories: (catRes.data.categories as Category[]) || [],
    ...(agRes ? { addonGroups: (agRes.data.addon_groups as AddonGroup[]) || [] } : {}),
    ...(pg
      ? {
          pagination: {
            total: Number(pg.total ?? 0),
            total_pages: Math.max(1, Number(pg.total_pages ?? 1)),
            has_more: Boolean(pg.has_more),
          },
        }
      : {}),
  };
}
