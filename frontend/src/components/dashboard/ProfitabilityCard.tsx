'use client';

import { BarChart3, ChefHat, TrendingUp } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';

export interface ProfitabilityData {
  cost_status: 'known' | 'partial' | 'unknown';
  ingredient_cost: number | null;
  profit: number | null;
  margin_percent: number | null;
}

export function ProfitabilityCard({ data }: { data: ProfitabilityData }) {
  const t = useTranslations('dashboard');
  const fmt = useFormatCurrency();

  return (
    <div className="mt-5 grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-sm sm:grid-cols-3">
      <div className="flex items-center gap-3 p-4 sm:p-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
          <ChefHat size={18} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{t('ingredientCost')}</p>
          <p className="mt-1 text-lg font-semibold text-foreground">
            {data.ingredient_cost !== null ? fmt(Number(data.ingredient_cost)) : t('costUnknown')}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-border p-4 sm:border-s sm:border-t-0 sm:p-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
          <TrendingUp size={18} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{t('grossProfit')}</p>
          <p className="mt-1 text-lg font-semibold text-foreground">
            {data.profit !== null ? fmt(Number(data.profit)) : t('costUnknown')}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-border p-4 sm:border-s sm:border-t-0 sm:p-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <BarChart3 size={18} />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{t('grossMargin')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="text-lg font-semibold text-foreground">
              {data.margin_percent !== null ? `${data.margin_percent}%` : t('costUnknown')}
            </p>
            {data.cost_status === 'partial' && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                {t('partialCost')}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
