/**
 * Public customer-facing QR menu, quote, promo, assist, and order submission routes.
 * Supports both secure token routing (?t=<token>) and dynamic cafe slug routing (?slug=<slug>&table=<id>).
 * Enforces strict tenant isolation so Cafe A's menu/orders never leak or mix with Cafe B.
 */
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import expressRateLimit from 'express-rate-limit';
import { normalizeCafeBranding } from '../../shared/branding';
import { TABLE_QR_TOKEN_PATTERN } from '../../shared/table-qr';
import { getDatabase } from '../db';
import { asyncHandler } from '../middleware/async-handler';
import { ChannelOrderError, receiveChannelOrder } from '../services/channel-orders';
import { CouponError, quoteCoupon } from '../services/coupons';
import { ForwardError } from '../services/gateway/api-forward';
import { buildPublicMenu, readProductImage } from '../services/gateway/menu';
import { quoteChannelOrder } from '../services/gateway/quote';
import { AssistError, receiveAssist } from '../services/table-assist';
import { isQrOrderingOpen } from '../services/table-qr';
import { resolveRequestHostSlug } from '../services/tenant-host';

const router = Router();

const readLimit = expressRateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
});

const writeLimit = expressRateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

type QrRow = {
  id: string;
  kind: 'table' | 'counter';
  table_id: string | null;
  cafe_id: string | null;
  enabled: number;
  table_label: string | null;
  table_active: number | null;
};

type CafeRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  currency: string;
  status: string;
  branding_json: string;
};

function resolveQrToken(token: unknown): QrRow | null {
  if (typeof token !== 'string' || !TABLE_QR_TOKEN_PATTERN.test(token)) return null;
  const row = getDatabase()
    .prepare(
      `SELECT c.id, c.kind, c.table_id, c.cafe_id, c.enabled, t.number AS table_label, t.is_active AS table_active
       FROM table_qr_codes c
       LEFT JOIN tables t ON t.id = c.table_id
       WHERE c.token = ?`,
    )
    .get(token) as QrRow | undefined;
  return row ?? null;
}

function resolveCafeBySlug(slug: string): CafeRow | null {
  if (!slug || !/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const row = getDatabase()
    .prepare(
      `SELECT id, slug, name, description, currency, status, branding_json
       FROM cafes WHERE slug = ? AND deleted_at IS NULL`,
    )
    .get(slug) as CafeRow | undefined;
  return row ?? null;
}

function resolveCafeById(cafeId: string): CafeRow | null {
  const row = getDatabase()
    .prepare(
      `SELECT id, slug, name, description, currency, status, branding_json
       FROM cafes WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(cafeId) as CafeRow | undefined;
  return row ?? null;
}

function filterMenuForCafe(baseMenu: ReturnType<typeof buildPublicMenu>, cafe: CafeRow | null) {
  if (!cafe) return baseMenu;
  const db = getDatabase();
  const catIds = new Set(
    (
      db
        .prepare('SELECT id FROM categories WHERE cafe_id = ? AND deleted_at IS NULL AND is_active = 1')
        .all(cafe.id) as { id: string }[]
    ).map((r) => r.id),
  );
  const prodIds = new Set(
    (
      db
        .prepare('SELECT id FROM products WHERE cafe_id = ? AND deleted_at IS NULL AND is_active = 1')
        .all(cafe.id) as { id: string }[]
    ).map((r) => r.id),
  );
  return {
    ...baseMenu,
    store: {
      ...baseMenu.store,
      name: cafe.name,
      currency: cafe.currency || baseMenu.store.currency,
    },
    categories: baseMenu.categories.filter((c) => catIds.has(c.id)),
    products: baseMenu.products.filter((p) => prodIds.has(p.id)),
  };
}

router.get(
  '/',
  readLimit,
  asyncHandler(async (req: Request, res: Response) => {
    const rawToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    const rawSlug =
      (typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '') ||
      (!rawToken ? (resolveRequestHostSlug(req) ?? '') : '');
    const rawTable = typeof req.query.table === 'string' ? req.query.table.trim() : '';

    let resolvedTable: { id: string | null; label: string; kind: 'table' | 'counter' } | null = null;
    let cafe: CafeRow | null = null;

    if (rawToken) {
      const row = resolveQrToken(rawToken);
      if (!row || row.enabled !== 1 || (row.kind === 'table' && row.table_active !== 1)) {
        res.status(404).json({
          error: 'This QR code is inactive or unavailable.',
          code: 'qr_unavailable',
        });
        return;
      }
      if (row.cafe_id) {
        cafe = resolveCafeById(row.cafe_id);
        if (cafe && cafe.status !== 'active') {
          res.status(403).json({
            error: 'This cafe menu is currently unavailable.',
            code: 'cafe_unavailable',
          });
          return;
        }
      }
      resolvedTable = {
        id: row.table_id,
        label: row.kind === 'counter' ? 'Counter' : row.table_label || 'Table',
        kind: row.kind,
      };
    } else if (rawSlug) {
      cafe = resolveCafeBySlug(rawSlug);
      if (!cafe || cafe.status !== 'active') {
        res.status(404).json({
          error: 'Cafe menu not found.',
          code: 'cafe_not_found',
        });
        return;
      }
      if (rawTable) {
        const tableRow = getDatabase()
          .prepare(
            `SELECT id, number FROM tables
             WHERE cafe_id = ? AND is_active = 1 AND (id = ? OR LOWER(number) = LOWER(?))
             LIMIT 1`,
          )
          .get(cafe.id, rawTable, rawTable) as { id: string; number: string } | undefined;
        if (tableRow) {
          resolvedTable = { id: tableRow.id, label: tableRow.number, kind: 'table' };
        }
      }
    }

    const baseMenu = buildPublicMenu();
    const scopedMenu = filterMenuForCafe(baseMenu, cafe);
    const branding = cafe
      ? normalizeCafeBranding(JSON.parse(cafe.branding_json || '{}'))
      : null;

    res.json({
      menu: {
        store: scopedMenu.store,
        categories: scopedMenu.categories,
        products: scopedMenu.products,
        addon_groups: scopedMenu.addon_groups,
      },
      cafe: cafe
        ? {
            slug: cafe.slug,
            name: cafe.name,
            description: cafe.description,
            currency: cafe.currency,
            branding,
          }
        : null,
      table: resolvedTable,
    });
  }),
);

router.get(
  '/image/:productId',
  readLimit,
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const productId = String(req.params.productId || '');
      const rawToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
      const rawSlug =
        (typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '') ||
        (!rawToken ? (resolveRequestHostSlug(req) ?? '') : '');
      if (rawToken || rawSlug) {
        const qrRow = rawToken ? resolveQrToken(rawToken) : null;
        const cafe = qrRow?.cafe_id ? resolveCafeById(qrRow.cafe_id) : rawSlug ? resolveCafeBySlug(rawSlug) : null;
        if (!cafe) {
          res.status(404).json({ error: 'Image not found' });
          return;
        }
        const belongs = getDatabase()
          .prepare('SELECT 1 FROM products WHERE id = ? AND cafe_id = ? AND deleted_at IS NULL')
          .get(productId, cafe.id);
        if (!belongs) {
          res.status(404).json({ error: 'Image not found' });
          return;
        }
      }
      const reply = readProductImage({
        product_id: productId,
        version: typeof req.query.v === 'string' ? req.query.v : '',
      });
      const buffer = Buffer.from(reply.data_base64, 'base64');
      res.setHeader('Content-Type', reply.content_type);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(buffer);
    } catch (error) {
      if (error instanceof ForwardError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      res.status(404).json({ error: 'Image not found' });
    }
  }),
);

router.post(
  '/quote',
  readLimit,
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const orderType = body.order_type === 'takeaway' ? 'takeaway' : 'dine_in';
      const quote = await quoteChannelOrder({
        order_type: orderType,
        items: Array.isArray(body.items) ? body.items : [],
      });

      const promoCode = typeof body.promo_code === 'string' ? body.promo_code.trim() : '';
      let promo: { code: string; discount: number; label: string } | null = null;
      let promoError: string | null = null;

      if (promoCode) {
        try {
          const couponQuote = quoteCoupon(getDatabase(), {
            code: promoCode,
            phone: typeof body.customer_phone === 'string' ? body.customer_phone.trim() : null,
            subtotal: quote.subtotal,
            decimals: quote.fraction_digits,
          });
          if (couponQuote && typeof couponQuote.discount_amount === 'number') {
            promo = {
              code: promoCode.toUpperCase(),
              discount: couponQuote.discount_amount,
              label: couponQuote.name || promoCode.toUpperCase(),
            };
          }
        } catch (error) {
          if (error instanceof CouponError) {
            promoError = error.message;
          } else {
            promoError = 'Promo code could not be applied';
          }
        }
      }

      const discount = promo?.discount ?? 0;
      const finalTotal = Math.max(
        0,
        Number((quote.total - discount).toFixed(quote.fraction_digits)),
      );

      res.json({
        ...quote,
        discount,
        total: finalTotal,
        promo,
        promo_error: promoError,
      });
    } catch (error) {
      if (error instanceof ChannelOrderError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      console.error('[API] Public menu quote failed:', error);
      res.status(500).json({ error: 'Unable to calculate order total' });
    }
  }),
);

router.post(
  '/order',
  writeLimit,
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
      const rawSlug =
        (typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '') ||
        (!rawToken ? (resolveRequestHostSlug(req) ?? '') : '');
      const rawTableId = typeof body.table_id === 'string' ? body.table_id.trim() : '';

      let tableId: string | null = null;
      let cafeId: string | null = null;
      let orderType: 'dine_in' | 'takeaway' = 'takeaway';

      if (rawToken) {
        const row = resolveQrToken(rawToken);
        if (!row || row.enabled !== 1 || (row.kind === 'table' && row.table_active !== 1)) {
          res.status(404).json({
            error: 'This QR code is inactive or unavailable.',
            code: 'qr_unavailable',
          });
          return;
        }
        cafeId = row.cafe_id ?? null;
        tableId = row.table_id;
        orderType = row.kind === 'table' ? 'dine_in' : 'takeaway';
        if (!isQrOrderingOpen(tableId)) {
          res.status(409).json({
            error: 'Online ordering is currently disabled for this menu.',
            code: 'ordering_disabled',
          });
          return;
        }
      } else if (rawSlug) {
        const cafe = resolveCafeBySlug(rawSlug);
        if (!cafe || cafe.status !== 'active') {
          res.status(404).json({ error: 'Cafe not found', code: 'cafe_not_found' });
          return;
        }
        cafeId = cafe.id;
        if (rawTableId) {
          const tableRow = getDatabase()
            .prepare('SELECT id FROM tables WHERE id = ? AND cafe_id = ? AND is_active = 1')
            .get(rawTableId, cafe.id) as { id: string } | undefined;
          if (!tableRow) {
            res.status(404).json({ error: 'Table not found for this cafe', code: 'table_unavailable' });
            return;
          }
          tableId = tableRow.id;
          orderType = 'dine_in';
        }
      } else if (!isQrOrderingOpen(null)) {
        res.status(409).json({
          error: 'Online ordering is currently disabled.',
          code: 'ordering_disabled',
        });
        return;
      }

      // Enforce product-to-cafe ownership so an order cannot reference another cafe's items.
      const items = Array.isArray(body.items) ? body.items : [];
      if (cafeId && items.length > 0) {
        const db = getDatabase();
        const checkProduct = db.prepare(
          'SELECT 1 FROM products WHERE id = ? AND cafe_id = ? AND deleted_at IS NULL AND is_active = 1',
        );
        for (const item of items) {
          const pid =
            item && typeof item === 'object' ? String((item as Record<string, unknown>).product_id ?? '') : '';
          if (!pid || !checkProduct.get(pid, cafeId)) {
            res.status(400).json({
              error: 'One or more menu items do not belong to this cafe.',
              code: 'invalid_items',
            });
            return;
          }
        }
      }

      const submission = {
        gateway_order_id:
          typeof body.client_order_id === 'string' && body.client_order_id.trim()
            ? body.client_order_id.trim()
            : randomUUID(),
        source: 'qr',
        order_type: orderType,
        table_id: tableId,
        customer:
          body.customer_name || body.customer_phone
            ? {
                name:
                  typeof body.customer_name === 'string'
                    ? body.customer_name.trim() || null
                    : null,
                phone:
                  typeof body.customer_phone === 'string'
                    ? body.customer_phone.trim() || null
                    : null,
              }
            : null,
        note: typeof body.note === 'string' ? body.note.trim() : null,
        items,
        payment_intent: body.payment_intent === 'pay_now' ? 'pay_now' : 'pay_later',
      };

      const result = await receiveChannelOrder(submission, { cafeId });
      if (cafeId) {
        getDatabase()
          .prepare('UPDATE channel_orders SET cafe_id = ? WHERE id = ? AND cafe_id IS NULL')
          .run(cafeId, result.order.id);
      }

      res.status(result.duplicate ? 200 : 201).json({
        order: {
          id: result.order.id,
          display_number: result.order.display_number,
          status: result.order.status,
          order_type: result.order.order_type,
          estimated_subtotal: result.order.estimated_subtotal,
          currency: result.order.currency,
        },
        duplicate: result.duplicate,
      });
    } catch (error) {
      if (error instanceof ChannelOrderError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      console.error('[API] Public menu order failed:', error);
      res.status(500).json({ error: 'Unable to place order' });
    }
  }),
);

router.get(
  '/order/:orderId/status',
  readLimit,
  asyncHandler(async (req: Request, res: Response) => {
    const orderId = String(req.params.orderId || '').trim();
    if (!orderId) {
      res.status(400).json({ error: 'Order ID is required' });
      return;
    }

    const rawToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    const rawSlug =
      (typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '') ||
      (!rawToken ? (resolveRequestHostSlug(req) ?? '') : '');

    let scopedCafeId: string | null = null;
    if (rawToken) {
      const qr = resolveQrToken(rawToken);
      if (!qr || qr.enabled !== 1) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      scopedCafeId = qr.cafe_id ?? null;
    } else if (rawSlug) {
      const cafe = resolveCafeBySlug(rawSlug);
      if (!cafe) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      scopedCafeId = cafe.id;
    }

    const db = getDatabase();
    const channelOrder = db
      .prepare(
        `SELECT id, display_number, status, order_id, cafe_id, COALESCE(decided_at, received_at) AS updated_at
         FROM channel_orders
         WHERE id = ? OR order_id = ?
         LIMIT 1`,
      )
      .get(orderId, orderId) as
      | {
          id: string;
          display_number: string;
          status: string;
          order_id: string | null;
          cafe_id: string | null;
          updated_at: string;
        }
      | undefined;

    if (!channelOrder || (scopedCafeId && channelOrder.cafe_id && channelOrder.cafe_id !== scopedCafeId)) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    let posStatus: string | null = null;
    if (channelOrder.order_id) {
      const posOrder = db
        .prepare('SELECT status FROM orders WHERE id = ? AND deleted_at IS NULL')
        .get(channelOrder.order_id) as { status: string } | undefined;
      posStatus = posOrder?.status ?? null;
    }

    const effective = (posStatus || channelOrder.status || 'pending').toLowerCase();
    const stage =
      effective === 'cancelled' || effective === 'rejected'
        ? 'cancelled'
        : effective === 'completed' || effective === 'served' || effective === 'paid'
          ? 'completed'
          : effective === 'ready'
            ? 'ready'
            : effective === 'preparing' || effective === 'accepted' || effective === 'in_progress'
              ? 'preparing'
              : 'received';

    res.json({
      order: {
        id: channelOrder.id,
        display_number: channelOrder.display_number,
        status: effective,
        stage,
        updated_at: channelOrder.updated_at,
      },
    });
  }),
);

router.post(
  '/assist',
  writeLimit,
  asyncHandler(async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
      const row = resolveQrToken(rawToken);
      if (!row || !row.table_id || row.enabled !== 1) {
        res.status(404).json({ error: 'Table QR code not found', code: 'qr_unavailable' });
        return;
      }
      const reply = receiveAssist({
        kind: body.kind,
        request_id: typeof body.request_id === 'string' ? body.request_id : randomUUID(),
        table_id: row.table_id,
      });
      res.json(reply);
    } catch (error) {
      if (error instanceof AssistError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      console.error('[API] Public menu assist failed:', error);
      res.status(500).json({ error: 'Unable to send request' });
    }
  }),
);

export const publicMenuRoutes = router;
