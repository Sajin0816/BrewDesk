'use client';

import { Button } from '@/components/ui/button';

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  hasMore: boolean;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export function PaginationBar({
  page,
  totalPages,
  total,
  hasMore,
  onPageChange,
  className = '',
}: PaginationBarProps) {
  if (totalPages <= 1) return null;
  return (
    <div
      className={`flex items-center justify-between border-t border-border px-4 py-3 text-sm ${className}`}
    >
      <span className="text-muted-foreground">
        {page} / {totalPages} ({total})
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          &lt;
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasMore && page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          &gt;
        </Button>
      </div>
    </div>
  );
}
