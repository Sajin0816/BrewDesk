import type Database from 'better-sqlite3';
import type { Request, Response } from 'express';

export interface PaginationParams {
  enabled: boolean;
  limit: number;
  offset: number;
  page: number;
}

export interface PaginationMeta {
  total: number;
  limit: number;
  per_page: number;
  offset: number;
  page: number;
  total_pages: number;
  has_more: boolean;
  next_offset: number | null;
}

export class PaginationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaginationError';
  }
}

export function parsePaginationQuery(req: Request, defaultLimit = 50, maxLimit = 500): PaginationParams {
  const enabled =
    req.query.page !== undefined ||
    req.query.per_page !== undefined ||
    req.query.limit !== undefined ||
    req.query.offset !== undefined;

  if (!enabled) {
    return { enabled: false, limit: defaultLimit, offset: 0, page: 1 };
  }

  const rawLimit = req.query.per_page ?? req.query.limit;
  let limit = defaultLimit;
  if (rawLimit !== undefined) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new PaginationError('per_page must be a positive integer');
    }
    limit = Math.min(parsed, maxLimit);
  }

  let offset = 0;
  let page = 1;
  if (req.query.offset !== undefined) {
    const parsedOffset = Number(req.query.offset);
    if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
      throw new PaginationError('offset must be a non-negative integer');
    }
    offset = parsedOffset;
    page = Math.floor(offset / limit) + 1;
  } else if (req.query.page !== undefined) {
    const parsedPage = Number(req.query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      throw new PaginationError('page must be a positive integer');
    }
    page = parsedPage;
    offset = (page - 1) * limit;
  }

  return { enabled: true, limit, offset, page };
}

export function parsePaginationOr400(
  req: Request,
  res: Response,
  defaultLimit = 50,
  maxLimit = 500,
): PaginationParams | null {
  try {
    return parsePaginationQuery(req, defaultLimit, maxLimit);
  } catch (error) {
    if (error instanceof PaginationError) {
      res.status(400).json({ error: error.message });
      return null;
    }
    throw error;
  }
}

export function runPaginatedQuery<T = unknown>(
  db: Database.Database,
  query: string,
  params: unknown[],
  pagination: PaginationParams,
): { rows: T[]; pagination?: PaginationMeta } {
  if (!pagination.enabled) {
    return { rows: db.prepare(query).all(...params) as T[] };
  }
  const total = Number(
    (db.prepare(`SELECT COUNT(*) AS total FROM (${query}) AS _paged_count`).get(...params) as {
      total?: number;
    })?.total ?? 0,
  );
  const rows = db.prepare(`${query} LIMIT ? OFFSET ?`).all(...params, pagination.limit, pagination.offset) as T[];
  const nextOffset = pagination.offset + rows.length < total ? pagination.offset + rows.length : null;
  return {
    rows,
    pagination: {
      total,
      limit: pagination.limit,
      per_page: pagination.limit,
      offset: pagination.offset,
      page: pagination.page,
      total_pages: Math.max(1, Math.ceil(total / pagination.limit)),
      has_more: nextOffset !== null,
      next_offset: nextOffset,
    },
  };
}
