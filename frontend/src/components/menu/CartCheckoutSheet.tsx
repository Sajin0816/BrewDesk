'use client';

import { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChevronLeft,
  Loader2,
  Minus,
  Plus,
  TicketPercent,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  cartItemUnitPrice,
  formatMenuMoney,
  productImageUrl,
  type PublicCartItem,
  type PublicMenuStore,
  type PublicQuoteResponse,
  type PublicTableContext,
} from './types';

interface CartCheckoutSheetProps {
  cart: PublicCartItem[];
  store: PublicMenuStore;
  table: PublicTableContext | null;
  token: string;
  slug?: string;
  onUpdateQuantity: (key: string, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onClearCart: () => void;
  onClose: () => void;
}

export function CartCheckoutSheet({
  cart,
  store,
  table,
  token,
  slug,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onClose,
}: CartCheckoutSheetProps) {
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState('');
  const [quoteState, setQuoteState] = useState<PublicQuoteResponse | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<{
    id: string;
    display_number: string;
    status: string;
    stage: string;
    total: number;
  } | null>(null);

  useEffect(() => {
    if (!placedOrder?.id) return;
    let active = true;
    const params = new URLSearchParams();
    if (token) params.set('t', token);
    if (slug) params.set('slug', slug);
    const qs = params.toString();
    const pollUrl = `/api/public/menu/order/${encodeURIComponent(placedOrder.id)}/status${qs ? `?${qs}` : ''}`;

    const poll = async () => {
      try {
        const res = await fetch(pollUrl);
        if (!res.ok || !active) return;
        const data = await res.json();
        if (active && data?.order) {
          setPlacedOrder((prev) =>
            prev
              ? {
                  ...prev,
                  status: data.order.status || prev.status,
                  stage: data.order.stage || prev.stage,
                }
              : prev,
          );
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    const timer = setInterval(poll, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [placedOrder?.id, token, slug]);

  const localSubtotal = cart.reduce(
    (sum, item) => sum + cartItemUnitPrice(item) * item.quantity,
    0,
  );

  const quote = cart.length === 0 ? null : quoteState;

  useEffect(() => {
    if (cart.length === 0) return;
    let active = true;
    fetch('/api/public/menu/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_type: table?.kind === 'table' ? 'dine_in' : 'takeaway',
        promo_code: appliedPromo || undefined,
        customer_phone: customerPhone.trim() || undefined,
        items: cart.map((item) => ({
          product_id: item.product.id,
          variant_id: item.variant?.id ?? null,
          quantity: item.quantity,
          addons: item.addons.map((a) => ({ id: a.id, quantity: a.quantity })),
        })),
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!active) return;
        if (res.ok) setQuoteState(data as PublicQuoteResponse);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setQuoting(false);
      });
    return () => {
      active = false;
    };
  }, [cart, appliedPromo, customerPhone, table?.kind]);

  const handleApplyPromo = (e: React.FormEvent) => {
    e.preventDefault();
    setQuoting(true);
    setAppliedPromo(promoInput.trim());
  };

  const handlePlaceOrder = async (paymentIntent: 'pay_now' | 'pay_later') => {
    if (cart.length === 0 || submitting) return;
    if (store.ordering.ask_name && !customerName.trim()) {
      setSubmitError('Please enter your name.');
      return;
    }
    if (store.ordering.ask_phone && !customerPhone.trim()) {
      setSubmitError('Please enter your phone number.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch('/api/public/menu/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token || undefined,
          slug: slug || undefined,
          table_id: table?.id || undefined,
          customer_name: customerName.trim() || undefined,
          customer_phone: customerPhone.trim() || undefined,
          note: orderNote.trim() || undefined,
          payment_intent: paymentIntent,
          items: cart.map((item) => ({
            product_id: item.product.id,
            variant_id: item.variant?.id ?? null,
            quantity: item.quantity,
            special_instructions: item.specialInstructions || undefined,
            addons: item.addons.map((a) => ({ id: a.id, quantity: a.quantity })),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data?.error || 'Could not place your order. Please try again.');
        return;
      }
      setPlacedOrder({
        id: data.order.id,
        display_number: data.order.display_number,
        status: data.order.status,
        stage: 'received',
        total: quote?.total ?? localSubtotal,
      });
      onClearCart();
    } catch {
      setSubmitError('Network error while placing your order. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (placedOrder) {
    const steps = [
      { key: 'received', label: 'Order Received' },
      { key: 'preparing', label: 'Preparing in Kitchen' },
      { key: 'ready', label: 'Ready to Serve' },
      { key: 'completed', label: 'Served / Completed' },
    ];
    const currentIdx = Math.max(
      0,
      steps.findIndex((s) => s.key === placedOrder.stage),
    );
    const isCancelled = placedOrder.stage === 'cancelled';

    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background p-6 text-center">
        <div className="w-full max-w-md rounded-3xl border border-border/60 bg-card p-8 shadow-xl">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-brand-light text-brand">
            <CheckCircle2 className="size-9" />
          </div>
          <h2 className="mt-4 text-2xl font-bold text-foreground">
            {isCancelled ? 'Order Cancelled' : 'Live Order Tracker'}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {isCancelled
              ? 'This order was cancelled. Please speak with staff if you need help.'
              : steps[currentIdx]?.label || 'Your order has been sent to the kitchen.'}
          </p>
          <div className="mt-5 rounded-2xl bg-muted/50 p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Order Number</p>
            <p className="mt-1 font-mono text-2xl font-bold text-brand">
              {placedOrder.display_number}
            </p>
            {table && (
              <p className="mt-1 text-xs font-medium text-muted-foreground">
                {table.kind === 'counter' ? 'Counter Pickup' : `Table ${table.label}`}
              </p>
            )}
          </div>

          {!isCancelled && (
            <div className="mt-5 space-y-2.5 text-left" data-testid="order-progress-tracker">
              {steps.map((step, idx) => {
                const done = idx <= currentIdx;
                const activeStep = idx === currentIdx;
                return (
                  <div
                    key={step.key}
                    className={cn(
                      'flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition-colors',
                      activeStep
                        ? 'border-brand bg-brand-light/40 font-semibold text-foreground'
                        : done
                          ? 'border-border/60 bg-muted/30 text-foreground'
                          : 'border-border/40 text-muted-foreground opacity-60',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                        done
                          ? 'bg-brand text-primary-foreground'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {idx + 1}
                    </span>
                    <span className="flex-1">{step.label}</span>
                    {activeStep && (
                      <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand">
                        Current
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="touch-target mt-6 w-full rounded-full bg-brand px-6 text-sm font-semibold text-primary-foreground hover:bg-brand-hover"
          >
            Back to Menu
          </button>
        </div>
      </div>
    );
  }

  const showPayNow = store.payments.pay_now || store.payments.manual_methods.length > 0;
  const subtotal = quote?.subtotal ?? localSubtotal;
  const tax = quote?.tax ?? 0;
  const discount = quote?.discount ?? 0;
  const total = quote?.total ?? localSubtotal;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background sm:items-center sm:justify-center sm:bg-black/50 sm:p-4">
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-card sm:h-[90vh] sm:max-w-lg sm:rounded-3xl sm:shadow-2xl">
        {/* Header */}
        <header className="flex items-center justify-between border-b border-border/60 px-4 py-3.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to menu"
            className="touch-target rounded-full hover:bg-muted"
          >
            <ChevronLeft className="size-5 rtl-flip" />
          </button>
          <div className="text-center">
            <h2 className="text-base font-bold text-foreground">Your Order Summary</h2>
            {table && (
              <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-brand">
                <Bell className="size-3" />
                <span>{table.kind === 'counter' ? 'Counter Order' : `Table ${table.label}`}</span>
              </p>
            )}
          </div>
          <div className="size-11" />
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 pb-32">
          {cart.length === 0 ? (
            <div className="py-16 text-center">
              <UtensilsCrossed className="mx-auto size-10 text-muted-foreground/50" />
              <p className="mt-3 text-sm font-medium text-foreground">Your order is empty</p>
              <button
                type="button"
                onClick={onClose}
                className="touch-target mt-4 rounded-full bg-brand px-5 text-sm font-semibold text-primary-foreground"
              >
                Browse Menu
              </button>
            </div>
          ) : (
            <>
              {/* Cart Items */}
              <div className="divide-y divide-border/50">
                {cart.map((item) => {
                  const linePrice = cartItemUnitPrice(item) * item.quantity;
                  return (
                    <div key={item.key} className="flex items-center gap-3 py-3.5">
                      <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-muted/50">
                        {item.product.has_image ? (
                          <img
                            src={productImageUrl(item.product.id, item.product.image_version)}
                            alt={item.product.name}
                            width={56}
                            height={56}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-brand-light text-brand/50">
                            <UtensilsCrossed className="size-5" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-foreground">
                          {item.product.name}
                        </p>
                        {(item.variant || item.addons.length > 0) && (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {[
                              item.variant?.name,
                              ...item.addons.map((a) =>
                                a.quantity > 1 ? `${a.name} x${a.quantity}` : a.name,
                              ),
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          </p>
                        )}
                        {item.specialInstructions && (
                          <p className="mt-0.5 truncate text-[11px] italic text-muted-foreground">
                            “{item.specialInstructions}”
                          </p>
                        )}
                        <p className="mt-1 text-xs font-bold tabular-nums text-brand">
                          {formatMenuMoney(linePrice, store.currency, store.fraction_digits)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            item.quantity === 1
                              ? onRemoveItem(item.key)
                              : onUpdateQuantity(item.key, -1)
                          }
                          aria-label={item.quantity === 1 ? 'Remove item' : 'Decrease quantity'}
                          className="flex size-7 items-center justify-center rounded-full bg-brand text-primary-foreground transition-transform hover:scale-105"
                        >
                          {item.quantity === 1 ? (
                            <Trash2 className="size-3.5" />
                          ) : (
                            <Minus className="size-3.5" />
                          )}
                        </button>
                        <span className="w-4 text-center text-sm font-bold tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateQuantity(item.key, 1)}
                          aria-label="Increase quantity"
                          className="flex size-7 items-center justify-center rounded-full bg-brand text-primary-foreground transition-transform hover:scale-105"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Promo Code */}
              <div className="mt-5">
                <h3 className="text-sm font-bold text-foreground">Have a Promo Code?</h3>
                <form
                  onSubmit={handleApplyPromo}
                  className="mt-2 flex items-center gap-2 rounded-2xl border border-border/70 bg-background px-3.5 py-2 focus-within:border-brand"
                >
                  <TicketPercent className="size-4 shrink-0 text-brand" />
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value)}
                    placeholder="Enter promo code"
                    className="w-full bg-transparent text-sm font-medium uppercase text-foreground placeholder:normal-case placeholder:text-muted-foreground focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold text-brand hover:bg-brand-light"
                  >
                    Enter
                  </button>
                </form>
                {quote?.promo && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600">
                    <CheckCircle2 className="size-3.5" />
                    <span>
                      Promo Applied: {quote.promo.code} (-
                      {formatMenuMoney(quote.promo.discount, store.currency, store.fraction_digits)})
                    </span>
                  </p>
                )}
                {quote?.promo_error && (
                  <p className="mt-1.5 text-xs font-medium text-destructive">{quote.promo_error}</p>
                )}
              </div>

              {/* Optional Customer Info */}
              {(store.ordering.ask_name || store.ordering.ask_phone) && (
                <div className="mt-5 grid gap-2.5">
                  {store.ordering.ask_name && (
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Your name *"
                      className="w-full rounded-xl border border-border/70 bg-background px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
                    />
                  )}
                  {store.ordering.ask_phone && (
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Phone number *"
                      className="w-full rounded-xl border border-border/70 bg-background px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
                    />
                  )}
                </div>
              )}

              <div className="mt-4">
                <input
                  type="text"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                  placeholder="Order note (optional)"
                  className="w-full rounded-xl border border-border/70 bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
                />
              </div>

              {/* Payment Summary */}
              <div className="mt-5">
                <h3 className="text-sm font-bold text-foreground">Payment Summary</h3>
                <div className="mt-2.5 space-y-2 rounded-2xl border border-border/60 bg-background/70 p-4 text-sm">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="tabular-nums font-medium text-foreground">
                      {formatMenuMoney(subtotal, store.currency, store.fraction_digits)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Tax & Service</span>
                    <span className="tabular-nums font-medium text-foreground">
                      {quoting
                        ? '...'
                        : formatMenuMoney(tax, store.currency, store.fraction_digits)}
                    </span>
                  </div>
                  {discount > 0 && (
                    <div className="flex items-center justify-between text-emerald-600">
                      <span>Promo Code</span>
                      <span className="tabular-nums font-medium">
                        -{formatMenuMoney(discount, store.currency, store.fraction_digits)}
                      </span>
                    </div>
                  )}
                  <div className="border-t border-border pt-2 flex items-center justify-between">
                    <span className="font-bold text-foreground">Total Payment</span>
                    <span className="text-base font-bold tabular-nums text-brand">
                      {formatMenuMoney(total, store.currency, store.fraction_digits)}
                    </span>
                  </div>
                </div>
                {store.ordering.pay_note && (
                  <p className="mt-2 text-xs text-muted-foreground">{store.ordering.pay_note}</p>
                )}
              </div>

              {submitError && (
                <p className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                  {submitError}
                </p>
              )}
            </>
          )}
        </div>

        {/* Bottom CTA */}
        {cart.length > 0 && (
          <div className="absolute inset-x-0 bottom-0 border-t border-border/60 bg-card/95 px-5 py-3.5 backdrop-blur-md">
            <div className={cn('grid gap-2.5', showPayNow ? 'grid-cols-2' : 'grid-cols-1')}>
              {showPayNow && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handlePlaceOrder('pay_now')}
                  className="touch-target rounded-full border border-brand bg-background px-4 text-sm font-semibold text-brand transition-colors hover:bg-brand-light disabled:opacity-50"
                >
                  Order & Pay Now
                </button>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => handlePlaceOrder('pay_later')}
                className="touch-target gap-2 rounded-full bg-brand px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-50"
              >
                {submitting && <Loader2 className="size-4 animate-spin" />}
                <span>Order Now</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
