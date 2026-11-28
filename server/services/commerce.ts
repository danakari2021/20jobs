/**
 * The public commerce engine.
 *
 * Carts, checkout, order lifecycle, bookings and quotes all resolve through the
 * same tenant-scoped services the admin app uses: an online order is a `sales`
 * row (source_channel = STOREFRONT) with server-computed prices, committed
 * stock and double-entry postings. Nothing is priced or reserved client-side.
 */
import { randomBytes } from 'node:crypto';
import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '../../shared/currency';
import {
  convertMinor,
  minorToDecimalString,
  mulQty,
  parseQtyMilli,
  roundHalfUpDiv,
} from '../../shared/money';
import { PAYMENT_ACCOUNT_CODE, type PaymentMethodKey } from '../../shared/permissions';
import {
  ORDER_TRANSITIONS,
  isStorePaymentMethod,
  type CartView,
  type OrderStatus,
  type PublicOrder,
  type StorePaymentMethod,
} from '../../shared/storefront';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, forbidden, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { postCashToSession } from './cash';
import { postJournalEntry } from './ledger';
import { createSale, getSale, voidSale } from './sales';
import { getTenant, latestRate } from './tenants';
import { customerAddresses, customerFavorites, setFavorite } from './customerPortal';
import { storeContext, type StoreContext } from './storefront';

interface CartRow {
  id: string;
  tenant_id: string;
  customer_id: string | null;
  guest_token: string | null;
  currency: string;
  status: string;
  coupon_code: string | null;
  fulfillment_mode: string;
  zone_id: string | null;
}

interface CartItemRow {
  id: string;
  product_id: string;
  qty_milli: string;
  unit_price_minor: string;
  note: string | null;
  name: string;
  unit: string;
  price_minor: string;
  track_inventory: boolean;
  is_active: boolean;
  is_published: boolean;
  image_url: string | null;
  qty_available_milli: string;
}

interface PromotionForCart {
  id: string;
  title: string;
  code: string | null;
  kind: string;
  value_bp: number;
  value_minor: string;
  min_order_minor: string;
}

function randomToken(): string {
  return randomBytes(24).toString('base64url');
}

function storeOrThrow(slug: string): Promise<StoreContext> {
  return storeContext(slug).then((ctx) => {
    if ('redirectTo' in ctx) {
      throw conflict('STORE_MOVED', 'This store has a new address', { redirectTo: ctx.redirectTo });
    }
    return ctx;
  });
}

function pickCurrency(ctx: StoreContext, requested: string | null | undefined): CurrencyCode {
  const enabled = ctx.settings.currencies;
  if (requested && isCurrencyCode(requested) && enabled.includes(requested)) return requested;
  if (isCurrencyCode(ctx.baseCurrency)) return ctx.baseCurrency;
  return 'USD';
}

async function rateFor(ctx: StoreContext, currency: CurrencyCode) {
  if (currency === ctx.baseCurrency) return { num: 1n, scale: 1n };
  const found = await latestRate(ctx.tenantId, ctx.baseCurrency, currency);
  if (!found) throw badRequest('MISSING_EXCHANGE_RATE', 'This currency has no exchange rate yet');
  return { num: found.num, scale: found.scale };
}

function toQtyString(qtyMilli: string): string {
  return minorToDecimalString(BigInt(qtyMilli), 3);
}

/* ------------------------------------------------------------------ */
/* customers                                                           */
/* ------------------------------------------------------------------ */

interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  user_id: string | null;
}

export async function findOrCreateCustomer(
  tenantId: string,
  input: { userId?: string | null; name?: string | null; phone?: string | null; email?: string | null },
): Promise<CustomerRow> {
  if (input.userId) {
    const existing = await queryOne<CustomerRow>(
      `SELECT id, name, phone, email, user_id FROM customers
        WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, input.userId],
    );
    if (existing) {
      if ((!existing.phone && input.phone) || (!existing.email && input.email)) {
        await query(
          `UPDATE customers SET phone = COALESCE(phone, $3), email = COALESCE(email, $4), updated_at = now()
            WHERE id = $1 AND tenant_id = $2`,
          [existing.id, tenantId, input.phone ?? null, input.email ?? null],
        );
      }
      return existing;
    }
    const created = await queryOne<CustomerRow>(
      `INSERT INTO customers (tenant_id, user_id, name, phone, email, source)
       VALUES ($1,$2,$3,$4,$5,'storefront')
       RETURNING id, name, phone, email, user_id`,
      [tenantId, input.userId, input.name?.trim() || 'Customer', input.phone?.trim() || null, input.email?.trim() || null],
    );
    if (!created) throw badRequest('CUSTOMER_CREATE_FAILED');
    return created;
  }

  const phone = input.phone?.trim();
  if (phone) {
    const existing = await queryOne<CustomerRow>(
      `SELECT id, name, phone, email, user_id FROM customers
        WHERE tenant_id = $1 AND phone = $2 ORDER BY created_at ASC LIMIT 1`,
      [tenantId, phone],
    );
    if (existing) return existing;
  }
  const created = await queryOne<CustomerRow>(
    `INSERT INTO customers (tenant_id, name, phone, email, source)
     VALUES ($1,$2,$3,$4,'storefront')
     RETURNING id, name, phone, email, user_id`,
    [tenantId, input.name?.trim() || 'Guest', phone || null, input.email?.trim() || null],
  );
  if (!created) throw badRequest('CUSTOMER_CREATE_FAILED');
  return created;
}

/* ------------------------------------------------------------------ */
/* carts                                                               */
/* ------------------------------------------------------------------ */

export async function resolveCart(
  ctx: StoreContext,
  token: string | null,
  customerId: string | null,
): Promise<{ cart: CartRow; token: string }> {
  if (token) {
    const cart = await queryOne<CartRow>(
      `SELECT id, tenant_id, customer_id, guest_token, currency, status, coupon_code, fulfillment_mode, zone_id
         FROM carts WHERE guest_token = $1 AND tenant_id = $2`,
      [token, ctx.tenantId],
    );
    if (cart && cart.status === 'open') {
      if (customerId && !cart.customer_id) {
        const own = await queryOne<CartRow>(
          `SELECT id, tenant_id, customer_id, guest_token, currency, status, coupon_code, fulfillment_mode, zone_id
             FROM carts WHERE tenant_id = $1 AND customer_id = $2 AND status = 'open' AND id <> $3
             ORDER BY updated_at DESC LIMIT 1`,
          [ctx.tenantId, customerId, cart.id],
        );
        if (own) {
          await mergeCarts(cart.id, own.id);
          return { cart: own, token: own.guest_token ?? token };
        }
        await query('UPDATE carts SET customer_id = $2, updated_at = now() WHERE id = $1', [cart.id, customerId]);
        cart.customer_id = customerId;
      }
      return { cart, token: cart.guest_token ?? token };
    }
  }

  if (customerId) {
    const own = await queryOne<CartRow>(
      `SELECT id, tenant_id, customer_id, guest_token, currency, status, coupon_code, fulfillment_mode, zone_id
         FROM carts WHERE tenant_id = $1 AND customer_id = $2 AND status = 'open'
         ORDER BY updated_at DESC LIMIT 1`,
      [ctx.tenantId, customerId],
    );
    if (own) return { cart: own, token: own.guest_token ?? randomToken() };
  }

  const newToken = randomToken();
  const mode = ctx.settings.fulfillment.pickup.enabled ? 'pickup' : 'delivery';
  const created = await queryOne<CartRow>(
    `INSERT INTO carts (tenant_id, customer_id, guest_token, currency, fulfillment_mode)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, tenant_id, customer_id, guest_token, currency, status, coupon_code, fulfillment_mode, zone_id`,
    [ctx.tenantId, customerId, newToken, ctx.baseCurrency, mode],
  );
  if (!created) throw badRequest('CART_CREATE_FAILED');
  return { cart: created, token: newToken };
}

async function mergeCarts(sourceId: string, targetId: string): Promise<void> {
  await query(
    `INSERT INTO cart_items (cart_id, tenant_id, product_id, qty_milli, unit_price_minor, note)
     SELECT $2, tenant_id, product_id, qty_milli, unit_price_minor, note FROM cart_items WHERE cart_id = $1
     ON CONFLICT (cart_id, product_id) DO UPDATE SET
       qty_milli = cart_items.qty_milli + EXCLUDED.qty_milli,
       updated_at = now()`,
    [sourceId, targetId],
  );
  await query(`UPDATE carts SET status = 'abandoned', updated_at = now() WHERE id = $1`, [sourceId]);
}

async function cartItems(cartId: string, tenantId: string): Promise<CartItemRow[]> {
  return query<CartItemRow>(
    `SELECT ci.id, ci.product_id, ci.qty_milli::text, ci.unit_price_minor::text, ci.note,
            p.name, p.unit, p.price_minor::text, p.track_inventory, p.is_active,
            COALESCE(si.is_published, false) AS is_published, si.image_url,
            COALESCE((SELECT SUM(il.qty_milli) FROM inventory_levels il
                       WHERE il.product_id = p.id AND il.tenant_id = p.tenant_id), 0)::text AS qty_available_milli
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id AND p.tenant_id = ci.tenant_id
       LEFT JOIN storefront_items si ON si.product_id = p.id AND si.tenant_id = p.tenant_id
      WHERE ci.cart_id = $1 AND ci.tenant_id = $2
      ORDER BY ci.created_at`,
    [cartId, tenantId],
  );
}

async function activePromotion(tenantId: string, code: string): Promise<PromotionForCart | null> {
  return queryOne<PromotionForCart>(
    `SELECT id, title, code, kind, value_bp, value_minor::text, min_order_minor::text
       FROM storefront_promotions
      WHERE tenant_id = $1 AND lower(code) = lower($2) AND is_active = true
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at >= now())
        AND kind IN ('percent', 'amount', 'free_delivery')
      LIMIT 1`,
    [tenantId, code],
  );
}

export async function cartView(ctx: StoreContext, cart: CartRow): Promise<CartView> {
  const currency = pickCurrency(ctx, cart.currency);
  const rate = await rateFor(ctx, currency);
  const items = await cartItems(cart.id, ctx.tenantId);

  let subtotalBase = 0n;
  const lines = items.map((item) => {
    const basePrice = BigInt(item.price_minor);
    const unit = convertMinor(basePrice, ctx.baseCurrency as CurrencyCode, currency, rate.num, rate.scale);
    const qty = BigInt(item.qty_milli);
    const availableQty = BigInt(item.qty_available_milli);
    const available = item.is_active && item.is_published && (!item.track_inventory || availableQty > 0n);
    const previousUnit = convertMinor(
      BigInt(item.unit_price_minor),
      ctx.baseCurrency as CurrencyCode,
      currency,
      rate.num,
      rate.scale,
    );
    subtotalBase += mulQty(basePrice, qty);
    return {
      id: item.id,
      productId: item.product_id,
      name: item.name,
      imageUrl: item.image_url,
      unit: item.unit,
      qtyMilli: item.qty_milli,
      unitPriceMinor: unit.toString(),
      lineTotalMinor: mulQty(unit, qty).toString(),
      available,
      availableQtyMilli: ctx.settings.showExactStock && item.track_inventory ? availableQty.toString() : null,
      priceChanged: BigInt(item.unit_price_minor) !== basePrice,
      previousUnitMinor: previousUnit.toString(),
      note: item.note,
    };
  });

  const subtotal = lines.reduce((sum, line) => sum + BigInt(line.lineTotalMinor), 0n);

  let discount = 0n;
  let coupon: CartView['coupon'] = null;
  let couponError: string | null = null;
  let freeDelivery = false;
  if (cart.coupon_code) {
    const promotion = await activePromotion(ctx.tenantId, cart.coupon_code);
    if (!promotion) {
      couponError = 'This code is not valid any more';
    } else if (subtotalBase < BigInt(promotion.min_order_minor)) {
      couponError = 'The basket is below this code’s minimum order';
    } else {
      coupon = { code: promotion.code ?? cart.coupon_code, title: promotion.title, kind: promotion.kind };
      if (promotion.kind === 'percent') {
        discount = roundHalfUpDiv(subtotal * BigInt(promotion.value_bp), 10000n);
      } else if (promotion.kind === 'amount') {
        discount = convertMinor(
          BigInt(promotion.value_minor),
          ctx.baseCurrency as CurrencyCode,
          currency,
          rate.num,
          rate.scale,
        );
      } else if (promotion.kind === 'free_delivery') {
        freeDelivery = true;
      }
    }
  }
  if (discount > subtotal) discount = subtotal;

  let deliveryFee = 0n;
  const mode = cart.fulfillment_mode === 'delivery' ? 'delivery' : 'pickup';
  if (mode === 'delivery' && ctx.settings.fulfillment.delivery.enabled) {
    const zone = ctx.settings.fulfillment.delivery.zones.find((candidate) => candidate.id === cart.zone_id);
    if (zone && !freeDelivery) {
      const freeOver = BigInt(zone.freeOverMinor);
      const qualifies = freeOver > 0n && subtotalBase >= freeOver;
      if (!qualifies) {
        deliveryFee = convertMinor(
          BigInt(zone.feeMinor),
          ctx.baseCurrency as CurrencyCode,
          currency,
          rate.num,
          rate.scale,
        );
      }
    }
  }

  const total = subtotal - discount + deliveryFee;
  return {
    token: cart.guest_token ?? '',
    currency,
    lines,
    subtotalMinor: subtotal.toString(),
    discountMinor: discount.toString(),
    deliveryFeeMinor: deliveryFee.toString(),
    totalMinor: (total < 0n ? 0n : total).toString(),
    itemCount: lines.length,
    coupon,
    couponError,
    fulfillmentMode: mode,
    zoneId: cart.zone_id,
    priceChanges: lines
      .filter((line) => line.priceChanged)
      .map((line) => ({
        productId: line.productId,
        name: line.name,
        fromMinor: line.previousUnitMinor,
        toMinor: line.unitPriceMinor,
      })),
  };
}

export async function getCart(ctx: StoreContext, token: string | null, customerId: string | null) {
  const { cart } = await resolveCart(ctx, token, customerId);
  return cartView(ctx, cart);
}

export async function addCartItem(
  ctx: StoreContext,
  token: string | null,
  customerId: string | null,
  input: { productId: string; qty: string; note?: string },
) {
  const { cart, token: cartToken } = await resolveCart(ctx, token, customerId);
  const qty = parseQtyMilli(input.qty);
  if (qty <= 0n) throw badRequest('INVALID_QTY', 'Choose a quantity above zero');
  if (qty > 100000n) throw badRequest('QTY_TOO_LARGE', 'That quantity is too large');

  const product = await queryOne<{ price_minor: string }>(
    `SELECT p.price_minor::text FROM storefront_items si
       JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
      WHERE si.tenant_id = $1 AND si.product_id = $2 AND si.is_published = true AND p.is_active = true`,
    [ctx.tenantId, input.productId],
  );
  if (!product) throw notFound('PRODUCT_NOT_FOUND');

  await query(
    `INSERT INTO cart_items (cart_id, tenant_id, product_id, qty_milli, unit_price_minor, note)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (cart_id, product_id) DO UPDATE SET
       qty_milli = cart_items.qty_milli + EXCLUDED.qty_milli,
       note = COALESCE(EXCLUDED.note, cart_items.note),
       updated_at = now()`,
    [cart.id, ctx.tenantId, input.productId, qty.toString(), product.price_minor, input.note?.slice(0, 300) ?? null],
  );
  await query('UPDATE carts SET updated_at = now() WHERE id = $1', [cart.id]);
  const view = await cartView(ctx, cart);
  return { ...view, token: cartToken };
}

export async function updateCartItem(
  ctx: StoreContext,
  token: string | null,
  customerId: string | null,
  itemId: string,
  input: { qty?: string; note?: string | null },
) {
  const { cart, token: cartToken } = await resolveCart(ctx, token, customerId);
  const item = await queryOne<{ id: string }>(
    'SELECT id FROM cart_items WHERE id = $1 AND cart_id = $2 AND tenant_id = $3',
    [itemId, cart.id, ctx.tenantId],
  );
  if (!item) throw notFound('CART_ITEM_NOT_FOUND');

  if (input.qty !== undefined) {
    const qty = parseQtyMilli(input.qty);
    if (qty <= 0n) {
      await query('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2', [itemId, cart.id]);
    } else {
      if (qty > 100000n) throw badRequest('QTY_TOO_LARGE');
      await query('UPDATE cart_items SET qty_milli = $3, updated_at = now() WHERE id = $1 AND cart_id = $2', [
        itemId,
        cart.id,
        qty.toString(),
      ]);
    }
  }
  if (input.note !== undefined) {
    await query('UPDATE cart_items SET note = $3, updated_at = now() WHERE id = $1 AND cart_id = $2', [
      itemId,
      cart.id,
      input.note?.slice(0, 300) ?? null,
    ]);
  }
  await query('UPDATE carts SET updated_at = now() WHERE id = $1', [cart.id]);
  const view = await cartView(ctx, cart);
  return { ...view, token: cartToken };
}

export async function removeCartItem(
  ctx: StoreContext,
  token: string | null,
  customerId: string | null,
  itemId: string,
) {
  const { cart, token: cartToken } = await resolveCart(ctx, token, customerId);
  await query('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2 AND tenant_id = $3', [
    itemId,
    cart.id,
    ctx.tenantId,
  ]);
  await query('UPDATE carts SET updated_at = now() WHERE id = $1', [cart.id]);
  const view = await cartView(ctx, cart);
  return { ...view, token: cartToken };
}

export async function clearCart(ctx: StoreContext, token: string | null, customerId: string | null) {
  const { cart, token: cartToken } = await resolveCart(ctx, token, customerId);
  await query('DELETE FROM cart_items WHERE cart_id = $1 AND tenant_id = $2', [cart.id, ctx.tenantId]);
  await query('UPDATE carts SET coupon_code = NULL, updated_at = now() WHERE id = $1', [cart.id]);
  const view = await cartView(ctx, cart);
  return { ...view, token: cartToken };
}

export async function setCartOptions(
  ctx: StoreContext,
  token: string | null,
  customerId: string | null,
  input: { couponCode?: string | null; fulfillmentMode?: 'pickup' | 'delivery'; zoneId?: string | null; currency?: string },
) {
  const { cart, token: cartToken } = await resolveCart(ctx, token, customerId);
  if (input.fulfillmentMode) {
    if (input.fulfillmentMode === 'pickup' && !ctx.settings.fulfillment.pickup.enabled) {
      throw badRequest('PICKUP_DISABLED', 'This store does not offer pickup');
    }
    if (input.fulfillmentMode === 'delivery' && !ctx.settings.fulfillment.delivery.enabled) {
      throw badRequest('DELIVERY_DISABLED', 'This store does not deliver');
    }
  }
  const zoneId =
    input.zoneId === undefined
      ? cart.zone_id
      : input.zoneId && ctx.settings.fulfillment.delivery.zones.some((zone) => zone.id === input.zoneId)
        ? input.zoneId
        : null;
  const currency = input.currency ? pickCurrency(ctx, input.currency) : pickCurrency(ctx, cart.currency);

  await query(
    `UPDATE carts SET
       coupon_code = CASE WHEN $2::boolean THEN $3 ELSE coupon_code END,
       fulfillment_mode = COALESCE($4, fulfillment_mode),
       zone_id = $5,
       currency = $6,
       updated_at = now()
     WHERE id = $1`,
    [
      cart.id,
      input.couponCode !== undefined,
      input.couponCode?.trim().toUpperCase() || null,
      input.fulfillmentMode ?? null,
      zoneId,
      currency,
    ],
  );
  const refreshed = await queryOne<CartRow>(
    `SELECT id, tenant_id, customer_id, guest_token, currency, status, coupon_code, fulfillment_mode, zone_id
       FROM carts WHERE id = $1`,
    [cart.id],
  );
  const view = await cartView(ctx, refreshed ?? cart);
  return { ...view, token: cartToken };
}

/* ------------------------------------------------------------------ */
/* checkout                                                           */
/* ------------------------------------------------------------------ */

export interface CheckoutInput {
  guest?: { name?: string; phone?: string; email?: string };
  fulfillmentMode: 'pickup' | 'delivery';
  zoneId?: string | null;
  address?: Record<string, string> | null;
  paymentMethod: StorePaymentMethod;
  notes?: string;
  acceptPriceChanges?: boolean;
  idempotencyKey: string;
}

export async function checkout(params: {
  slug: string;
  cartToken: string | null;
  user: { id: string; email: string; fullName: string } | null;
  input: CheckoutInput;
}) {
  const { slug, cartToken, user, input } = params;
  const ctx = await storeOrThrow(slug);
  if (!ctx.settings.enabled || !ctx.settings.published) throw notFound('STORE_NOT_FOUND');
  if (!ctx.settings.orderingEnabled) throw conflict('STORE_CLOSED', 'Online ordering is paused right now');

  if (!isStorePaymentMethod(input.paymentMethod)) throw badRequest('INVALID_PAYMENT_METHOD');
  if (!ctx.settings.paymentMethods.includes(input.paymentMethod)) {
    throw badRequest('PAYMENT_METHOD_DISABLED', 'That payment method is not available');
  }
  if (!user && (!ctx.settings.guestCheckout || ctx.settings.customerRegistration === 'closed')) {
    throw forbidden('LOGIN_REQUIRED', 'Sign in to place this order');
  }
  if (!user && !input.guest?.name?.trim()) throw badRequest('NAME_REQUIRED', 'Enter your name');
  if (!user && !input.guest?.phone?.trim()) throw badRequest('PHONE_REQUIRED', 'Enter a phone number');

  // A retried submission returns the original order even after the cart closed.
  const replay = await queryOne<{ id: string }>(
    'SELECT id FROM sales WHERE tenant_id = $1 AND idempotency_key = $2',
    [ctx.tenantId, input.idempotencyKey],
  );
  if (replay) {
    const sale = await getSale(ctx.tenantId, replay.id);
    return { order: toPublicOrder(sale), token: sale.publicToken ?? '', duplicate: true };
  }

  const signedInCustomer = user
    ? await findOrCreateCustomer(ctx.tenantId, {
        userId: user.id,
        name: user.fullName,
        email: user.email,
      })
    : null;
  const { cart } = await resolveCart(ctx, cartToken, signedInCustomer?.id ?? null);
  const items = await cartItems(cart.id, ctx.tenantId);
  if (items.length === 0) throw badRequest('EMPTY_CART', 'Your cart is empty');

  // Fulfilment is re-validated against the store settings, never the client.
  if (input.fulfillmentMode === 'pickup' && !ctx.settings.fulfillment.pickup.enabled) {
    throw badRequest('PICKUP_DISABLED', 'This store does not offer pickup');
  }
  if (input.fulfillmentMode === 'delivery') {
    if (!ctx.settings.fulfillment.delivery.enabled) throw badRequest('DELIVERY_DISABLED', 'This store does not deliver');
    if (!input.address || Object.values(input.address).every((value) => !String(value ?? '').trim())) {
      throw badRequest('ADDRESS_REQUIRED', 'Add a delivery address');
    }
    if (input.zoneId && !ctx.settings.fulfillment.delivery.zones.some((zone) => zone.id === input.zoneId)) {
      throw badRequest('ZONE_NOT_FOUND', 'Choose a delivery zone');
    }
  }

  // Re-price from the catalogue: the browser's totals are never trusted.
  await query('UPDATE carts SET fulfillment_mode = $2, zone_id = $3, updated_at = now() WHERE id = $1', [
    cart.id,
    input.fulfillmentMode,
    input.zoneId ?? null,
  ]);
  cart.fulfillment_mode = input.fulfillmentMode;
  cart.zone_id = input.zoneId ?? null;
  const view = await cartView(ctx, cart);

  if (view.priceChanges.length > 0 && !input.acceptPriceChanges) {
    throw conflict('PRICE_CHANGED', 'Prices changed since you added these items', {
      changes: view.priceChanges,
    });
  }

  const unavailable = view.lines.filter((line) => !line.available);
  if (unavailable.length > 0) {
    throw conflict('ITEM_UNAVAILABLE', 'Some items are no longer available', {
      items: unavailable.map((line) => line.name),
    });
  }

  // Minimum order is configured in the business currency.
  const currency = view.currency as CurrencyCode;
  const rate = await rateFor(ctx, currency);
  const subtotalBase = view.lines.reduce((sum, line) => {
    const baseUnit = convertMinor(
      BigInt(line.unitPriceMinor),
      currency,
      ctx.baseCurrency as CurrencyCode,
      rate.scale,
      rate.num,
    );
    return sum + mulQty(baseUnit, BigInt(line.qtyMilli));
  }, 0n);
  if (input.fulfillmentMode === 'delivery') {
    const zone = ctx.settings.fulfillment.delivery.zones.find((candidate) => candidate.id === input.zoneId);
    const minimum = zone ? BigInt(zone.minOrderMinor) : BigInt(ctx.settings.fulfillment.delivery.minOrderMinor);
    if (minimum > 0n && subtotalBase < minimum) {
      throw badRequest('MIN_ORDER', 'The basket is below this zone’s minimum order');
    }
  }

  const tenant = await getTenant(ctx.tenantId);
  const customer =
    signedInCustomer ??
    (await findOrCreateCustomer(ctx.tenantId, {
      name: input.guest?.name ?? null,
      phone: input.guest?.phone ?? null,
      email: input.guest?.email ?? null,
    }));

  const paymentStatus =
    input.paymentMethod === 'bank_transfer' ? ('pending_verification' as const) : ('unpaid' as const);
  const publicToken = randomToken();
  const deliveryFee = BigInt(view.deliveryFeeMinor);
  const discount = BigInt(view.discountMinor);

  const result = await createSale({
    tenantId: ctx.tenantId,
    tenant,
    actorUserId: user?.id ?? null,
    role: 'customer',
    input: {
      currency,
      customerId: customer.id,
      customerName: customer.name,
      channel: user ? 'CUSTOMER_APP' : 'STOREFRONT',
      status: 'pending',
      allowUnpaid: true,
      paymentStatus,
      stockKind: 'online_sale',
      idempotencyKey: input.idempotencyKey,
      publicToken,
      lines: items.map((item) => ({ productId: item.product_id, qty: toQtyString(item.qty_milli) })),
      payments: [],
      discount: discount > 0n ? minorToDecimalString(discount, CURRENCIES[currency].minorUnits) : undefined,
      fees:
        deliveryFee > 0n
          ? [{ name: 'Delivery', amount: minorToDecimalString(deliveryFee, CURRENCIES[currency].minorUnits) }]
          : [],
      customerNote: input.notes?.slice(0, 1000),
      fulfillment: {
        mode: input.fulfillmentMode,
        address: input.fulfillmentMode === 'delivery' ? input.address ?? null : null,
        zoneId: input.zoneId ?? null,
      },
      metadata: {
        deliveryFeeMinor: deliveryFee.toString(),
        paymentMethod: input.paymentMethod,
        couponCode: view.coupon?.code ?? null,
        items: items.map((item) => ({
          productId: item.product_id,
          name: item.name,
          qtyMilli: item.qty_milli,
          note: item.note,
        })),
      },
    },
  });

  if (!result.duplicate) {
    await withTransaction(async (db) => {
      for (const item of items) {
        const product = await db.query<{ track_inventory: boolean }>(
          'SELECT track_inventory FROM products WHERE id = $1 AND tenant_id = $2',
          [item.product_id, ctx.tenantId],
        );
        if (!product.rows[0]?.track_inventory) continue;
        await db.query(
          `INSERT INTO inventory_reservations
             (tenant_id, sale_id, product_id, warehouse_id, qty_milli, status)
           VALUES ($1,$2,$3,$4,$5,'committed')`,
          [ctx.tenantId, result.saleId, item.product_id, result.warehouseId, item.qty_milli],
        );
      }
      await db.query(
        `INSERT INTO order_status_history (tenant_id, sale_id, status, payment_status, note, actor_kind, actor_user_id)
         VALUES ($1,$2,'pending',$3,$4,$5,$6)`,
        [
          ctx.tenantId,
          result.saleId,
          paymentStatus,
          'Order placed from the online store',
          user ? 'customer' : 'system',
          user?.id ?? null,
        ],
      );
    });
    await query(`UPDATE carts SET status = 'converted', updated_at = now() WHERE id = $1`, [cart.id]);
    await notifyCustomer(ctx.tenantId, result.saleId, 'order_submitted', 'Order received', 'We received your order and will confirm it shortly.', 'placed');
  }

  const sale = await getSale(ctx.tenantId, result.saleId);
  return { order: toPublicOrder(sale), token: sale.publicToken ?? publicToken, duplicate: Boolean(result.duplicate) };
}

/* ------------------------------------------------------------------ */
/* order views and lifecycle                                          */
/* ------------------------------------------------------------------ */

interface SaleViewRow {
  id: string;
  number: string;
  status: string;
  payment_status: string;
  fulfillment_status: string | null;
  fulfillment_mode: string | null;
  currency: string;
  subtotal_minor: string;
  discount_minor: string;
  tax_minor: string;
  total_minor: string;
  paid_minor: string;
  customer_name: string | null;
  customer_note: string | null;
  delivery_address: Record<string, string> | null;
  channel_metadata: Record<string, unknown>;
  public_token: string | null;
  created_at: string;
  customer_phone: string | null;
  source_channel: string;
  tenant_id: string;
}

function toPublicOrder(sale: {
  number: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string | null;
  fulfillmentMode: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  customerName: string | null;
  customerPhone?: string | null;
  customerNote: string | null;
  deliveryAddress: Record<string, string> | null;
  channelMetadata: Record<string, unknown>;
  publicToken: string | null;
  createdAt: string;
  lines: Array<{ name: string; qtyMilli: string; unit: string; unitPriceMinor: string; lineTotalMinor: string }>;
  history?: Array<{ status: string; note: string | null; at: string }>;
}): PublicOrder {
  const meta = sale.channelMetadata ?? {};
  return {
    number: sale.number,
    token: sale.publicToken ?? '',
    status: sale.status,
    paymentStatus: sale.paymentStatus,
    fulfillmentStatus: sale.fulfillmentStatus ?? 'pending',
    fulfillmentMode: sale.fulfillmentMode,
    currency: sale.currency,
    subtotalMinor: sale.subtotalMinor,
    discountMinor: sale.discountMinor,
    taxMinor: sale.taxMinor,
    deliveryFeeMinor: String(meta.deliveryFeeMinor ?? '0'),
    totalMinor: sale.totalMinor,
    paidMinor: sale.paidMinor,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone ?? null,
    customerNote: sale.customerNote,
    deliveryAddress: sale.deliveryAddress,
    paymentMethod: (meta.paymentMethod as string | undefined) ?? null,
    createdAt: sale.createdAt,
    lines: sale.lines.map((line) => ({
      name: line.name,
      qtyMilli: line.qtyMilli,
      unit: line.unit,
      unitPriceMinor: line.unitPriceMinor,
      lineTotalMinor: line.lineTotalMinor,
    })),
    history: (sale.history ?? []).map((entry) => ({ status: entry.status, note: entry.note, at: entry.at })),
  };
}

export async function getOrderByToken(token: string): Promise<PublicOrder> {
  const row = await queryOne<SaleViewRow>(
    `SELECT s.id, s.number, s.status, s.payment_status, s.fulfillment_status, s.fulfillment_mode,
            s.currency, s.subtotal_minor::text, s.discount_minor::text, s.tax_minor::text,
            s.total_minor::text, s.paid_minor::text, s.customer_name, s.customer_note,
            s.delivery_address, s.channel_metadata, s.public_token, s.created_at, s.source_channel,
            s.tenant_id, c.phone AS customer_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.public_token = $1 AND s.source_channel <> 'POS'`,
    [token],
  );
  if (!row) throw notFound('ORDER_NOT_FOUND');
  const sale = await getSale(row.tenant_id, row.id);
  return toPublicOrder(sale);
}

async function notifyCustomer(
  tenantId: string,
  saleId: string,
  kind: string,
  title: string,
  body: string,
  dedupe: string,
): Promise<void> {
  await query(
    `INSERT INTO customer_notifications (tenant_id, customer_id, user_id, sale_id, kind, title, body, dedupe_key)
     SELECT s.tenant_id, s.customer_id, c.user_id, s.id, $3, $4, $5, $6
       FROM sales s JOIN customers c ON c.id = s.customer_id
      WHERE s.id = $2 AND s.tenant_id = $1 AND s.customer_id IS NOT NULL
     ON CONFLICT DO NOTHING`,
    [tenantId, saleId, kind, title, body, `${saleId}:${dedupe}`],
  );
}

const STATUS_FULFILMENT: Record<string, string> = {
  confirmed: 'confirmed',
  processing: 'preparing',
  ready: 'ready',
  out_for_delivery: 'dispatched',
  completed: 'completed',
  cancelled: 'cancelled',
  returned: 'returned',
};

const STATUS_MESSAGES: Record<string, { kind: string; title: string; body: string }> = {
  confirmed: { kind: 'order_accepted', title: 'Order confirmed', body: 'The business confirmed your order.' },
  processing: { kind: 'order_preparing', title: 'Order being prepared', body: 'Your order is being prepared.' },
  ready: { kind: 'order_ready', title: 'Ready for pickup', body: 'Your order is ready to collect.' },
  out_for_delivery: { kind: 'order_dispatched', title: 'Out for delivery', body: 'Your order is on its way.' },
  completed: { kind: 'order_completed', title: 'Order completed', body: 'Thank you for shopping with us.' },
  cancelled: { kind: 'order_cancelled', title: 'Order cancelled', body: 'This order was cancelled.' },
  returned: { kind: 'order_returned', title: 'Order returned', body: 'This order was recorded as returned.' },
};

export async function updateOrderStatus(
  tenantId: string,
  actor: { userId: string | null; kind: 'staff' | 'customer' | 'system' },
  saleId: string,
  status: OrderStatus,
  note?: string,
) {
  const sale = await queryOne<{
    id: string;
    status: string;
    source_channel: string;
    customer_id: string | null;
    payment_status: string;
  }>('SELECT id, status, source_channel, customer_id, payment_status FROM sales WHERE id = $1 AND tenant_id = $2', [
    saleId,
    tenantId,
  ]);
  if (!sale) throw notFound('ORDER_NOT_FOUND');
  if (sale.source_channel === 'POS') throw badRequest('NOT_ONLINE_ORDER', 'This is a point-of-sale sale');

  const allowed = ORDER_TRANSITIONS[sale.status] ?? [];
  if (!allowed.includes(status)) {
    throw conflict('INVALID_TRANSITION', `An order in ${sale.status} cannot become ${status}`);
  }
  if (actor.kind === 'customer' && !['pending', 'confirmed'].includes(sale.status)) {
    throw forbidden('CANCEL_WINDOW_CLOSED', 'This order can no longer be cancelled online');
  }

  if (status === 'cancelled') {
    await voidSale(tenantId, actor.userId, saleId, {
      statuses: [sale.status],
      newStatus: 'cancelled',
      reason: note ?? 'Online order cancelled',
    });
    await query(
      `UPDATE sales SET fulfillment_status = 'cancelled' WHERE id = $1 AND tenant_id = $2`,
      [saleId, tenantId],
    );
    await query(
      `UPDATE inventory_reservations SET status = 'released', released_at = now()
        WHERE sale_id = $1 AND status <> 'released'`,
      [saleId],
    );
  } else {
    await query(`UPDATE sales SET status = $3, fulfillment_status = $4 WHERE id = $1 AND tenant_id = $2`, [
      saleId,
      tenantId,
      status,
      STATUS_FULFILMENT[status] ?? status,
    ]);
  }

  await query(
    `INSERT INTO order_status_history (tenant_id, sale_id, status, payment_status, note, actor_kind, actor_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [tenantId, saleId, status, sale.payment_status, note?.slice(0, 500) ?? null, actor.kind, actor.userId],
  );
  const message = STATUS_MESSAGES[status];
  if (message) {
    await notifyCustomer(tenantId, saleId, message.kind, message.title, message.body, status);
  }
  await recordAudit(pool, {
    tenantId,
    actorUserId: actor.userId,
    action: `order.${status}`,
    entityType: 'sale',
    entityId: saleId,
    metadata: { from: sale.status, by: actor.kind },
  });
  return { status };
}

export async function requestCancellation(token: string, reason?: string) {
  const sale = await queryOne<{ id: string; tenant_id: string; status: string }>(
    `SELECT id, tenant_id, status FROM sales WHERE public_token = $1 AND source_channel <> 'POS'`,
    [token],
  );
  if (!sale) throw notFound('ORDER_NOT_FOUND');
  if (!['pending', 'confirmed'].includes(sale.status)) {
    throw conflict('CANCEL_WINDOW_CLOSED', 'This order can no longer be cancelled online');
  }
  await updateOrderStatus(sale.tenant_id, { userId: null, kind: 'customer' }, sale.id, 'cancelled', reason ?? 'Cancelled by the customer');
  return { status: 'cancelled' };
}

export async function collectOrderPayment(
  tenantId: string,
  actorUserId: string,
  saleId: string,
  method: 'cash' | 'card' | 'transfer',
) {
  const result = await withTransaction(async (db) => {
    const sale = await db.query<{
      id: string;
      number: string;
      status: string;
      source_channel: string;
      currency: string;
      total_minor: string;
      paid_minor: string;
      fx_rate_num: string;
      fx_rate_scale: string;
      branch_id: string;
      customer_id: string | null;
    }>(
      `SELECT id, number, status, source_channel, currency, total_minor::text, paid_minor::text,
              fx_rate_num::text, fx_rate_scale::text, branch_id, customer_id
         FROM sales WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [saleId, tenantId],
    );
    if (sale.rows.length === 0) throw notFound('ORDER_NOT_FOUND');
    const row = sale.rows[0];
    if (row.source_channel === 'POS') throw badRequest('NOT_ONLINE_ORDER');
    if (row.status === 'cancelled') throw conflict('ORDER_CANCELLED');
    const total = BigInt(row.total_minor);
    const paid = BigInt(row.paid_minor);
    if (paid >= total) throw conflict('ALREADY_PAID', 'This order is already paid');
    const amount = total - paid;

    const base = await db.query<{ base_currency: string }>('SELECT base_currency FROM tenants WHERE id = $1', [
      tenantId,
    ]);
    const baseCurrency = base.rows[0]?.base_currency ?? row.currency;
    const fxNum = BigInt(row.fx_rate_num);
    const fxScale = BigInt(row.fx_rate_scale);
    const amountBase = convertMinor(amount, row.currency as CurrencyCode, baseCurrency as CurrencyCode, fxScale, fxNum);

    await db.query(
      `INSERT INTO sale_payments (tenant_id, sale_id, method, amount_minor, currency, amount_base_minor, reference)
       VALUES ($1,$2,$3,$4,$5,$6,'online collection')`,
      [tenantId, saleId, method, amount.toString(), row.currency, amountBase.toString()],
    );
    await db.query(
      `UPDATE sales SET paid_minor = $3, payment_status = 'paid' WHERE id = $1 AND tenant_id = $2`,
      [saleId, tenantId, total.toString()],
    );

    await postJournalEntry(db, {
      tenantId,
      memo: `Payment for ${row.number}`,
      sourceType: 'sale_payment',
      sourceId: saleId,
      actorUserId,
      currency: baseCurrency,
      lines: [
        { accountCode: PAYMENT_ACCOUNT_CODE[method as PaymentMethodKey] ?? '1000', debit: amountBase, memo: `Order ${row.number}` },
        { accountCode: '1100', credit: amountBase, memo: `Order ${row.number}` },
      ],
    });

    if (method === 'cash') {
      await postCashToSession(db, {
        tenantId,
        branchId: row.branch_id,
        kind: 'sale',
        amountMinor: amount,
        currency: row.currency,
        amountBaseMinor: amountBase,
        method: 'cash',
        refType: 'sale',
        refId: saleId,
        note: row.number,
        actorUserId,
      });
    }

    if (row.customer_id) {
      await db.query(
        `INSERT INTO party_ledger
           (tenant_id, party_type, party_id, entry_type, amount_minor, currency, memo, ref_type, ref_id, actor_user_id)
         VALUES ($1,'customer',$2,'payment',$3,$4,$5,'sale',$6,$7)`,
        [tenantId, row.customer_id, (-amountBase).toString(), baseCurrency, `Payment ${row.number}`, saleId, actorUserId],
      );
    }

    await db.query(
      `INSERT INTO order_status_history (tenant_id, sale_id, status, payment_status, note, actor_kind, actor_user_id)
       VALUES ($1,$2,$3,'paid',$4,'staff',$5)`,
      [tenantId, saleId, row.status, `Payment collected by ${method}`, actorUserId],
    );

    return { amountMinor: amount.toString(), currency: row.currency };
  });

  await notifyCustomer(tenantId, saleId, 'payment_confirmed', 'Payment confirmed', 'Your payment was received.', 'paid');
  return result;
}

export async function listOnlineOrders(tenantId: string, options: { status?: string; limit?: number } = {}) {
  return query<{
    id: string;
    number: string;
    status: string;
    paymentStatus: string;
    fulfillmentStatus: string | null;
    fulfillmentMode: string | null;
    currency: string;
    totalMinor: string;
    paidMinor: string;
    createdAt: string;
    customerName: string | null;
    customerPhone: string | null;
    lineCount: string;
    sourceChannel: string;
  }>(
    `SELECT s.id, s.number, s.status, s.payment_status AS "paymentStatus",
            s.fulfillment_status AS "fulfillmentStatus", s.fulfillment_mode AS "fulfillmentMode",
            s.currency, s.total_minor::text AS "totalMinor", s.paid_minor::text AS "paidMinor",
            s.created_at AS "createdAt", s.customer_name AS "customerName",
            c.phone AS "customerPhone", s.source_channel AS "sourceChannel",
            (SELECT COUNT(*) FROM sale_lines sl WHERE sl.sale_id = s.id)::text AS "lineCount"
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.tenant_id = $1 AND s.source_channel <> 'POS'
        AND ($2::text IS NULL OR s.status = $2)
      ORDER BY s.created_at DESC
      LIMIT $3`,
    [tenantId, options.status ?? null, Math.min(options.limit ?? 100, 200)],
  );
}

/* ------------------------------------------------------------------ */
/* appointments                                                        */
/* ------------------------------------------------------------------ */

export async function createAppointment(
  slug: string,
  input: {
    productId: string;
    name: string;
    phone: string;
    email?: string;
    staffId?: string | null;
    startsAt: string;
    notes?: string;
    userId?: string | null;
  },
) {
  const ctx = await storeOrThrow(slug);
  if (!ctx.settings.enabled || !ctx.settings.published || !ctx.settings.orderingEnabled) {
    throw conflict('STORE_CLOSED', 'Booking is paused right now');
  }
  const product = await queryOne<{ id: string; name: string; attributes: Record<string, unknown> }>(
    `SELECT p.id, p.name, p.attributes FROM storefront_items si
       JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
      WHERE si.tenant_id = $1 AND si.product_id = $2 AND si.is_published = true AND p.is_active = true`,
    [ctx.tenantId, input.productId],
  );
  if (!product) throw notFound('SERVICE_NOT_FOUND');

  const starts = new Date(input.startsAt);
  if (Number.isNaN(starts.getTime())) throw badRequest('INVALID_TIME', 'Choose a valid date and time');
  if (starts.getTime() < Date.now() - 60_000) throw badRequest('PAST_SLOT', 'Choose a future time');
  const duration = Math.max(15, Math.min(480, Math.trunc(Number(product.attributes?.durationMinutes ?? 30)) || 30));
  const ends = new Date(starts.getTime() + duration * 60_000);

  let staffId: string | null = null;
  if (input.staffId) {
    const staff = await queryOne<{ user_id: string }>(
      `SELECT user_id FROM memberships
        WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'`,
      [ctx.tenantId, input.staffId],
    );
    if (!staff) throw badRequest('STAFF_NOT_FOUND', 'Choose a member of staff');
    staffId = input.staffId;
  }

  const customer = await findOrCreateCustomer(ctx.tenantId, {
    userId: input.userId ?? null,
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
  });

  const token = randomToken();
  try {
    await query(
      `INSERT INTO service_appointments
         (tenant_id, product_id, customer_id, customer_name, customer_phone, customer_email,
          staff_user_id, starts_at, ends_at, notes, public_token)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        ctx.tenantId,
        product.id,
        customer.id,
        input.name.trim().slice(0, 160),
        input.phone.trim().slice(0, 40),
        input.email?.trim() || null,
        staffId,
        starts.toISOString(),
        ends.toISOString(),
        input.notes?.slice(0, 1000) ?? null,
        token,
      ],
    );
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw conflict('SLOT_TAKEN', 'That time is already booked');
    }
    throw error;
  }

  await query(
    `INSERT INTO customer_notifications (tenant_id, customer_id, user_id, kind, title, body, dedupe_key)
     VALUES ($1,$2,$3,'appointment_requested','Booking received',$4,$5)
     ON CONFLICT DO NOTHING`,
    [ctx.tenantId, customer.id, customer.user_id, `${product.name} — ${starts.toISOString()}`, `apt:${token}`],
  );

  return {
    token,
    startsAt: starts.toISOString(),
    endsAt: ends.toISOString(),
    serviceName: product.name,
    staffId,
  };
}

export async function listAppointments(tenantId: string, status?: string) {
  return query<{
    id: string;
    customerName: string;
    customerPhone: string;
    serviceName: string;
    staffName: string | null;
    startsAt: string;
    endsAt: string;
    status: string;
    notes: string | null;
    createdAt: string;
  }>(
    `SELECT a.id, a.customer_name AS "customerName", a.customer_phone AS "customerPhone",
            p.name AS "serviceName", u.full_name AS "staffName", a.starts_at AS "startsAt",
            a.ends_at AS "endsAt", a.status, a.notes, a.created_at AS "createdAt"
       FROM service_appointments a
       JOIN products p ON p.id = a.product_id
       LEFT JOIN users u ON u.id = a.staff_user_id
      WHERE a.tenant_id = $1 AND ($2::text IS NULL OR a.status = $2)
      ORDER BY a.starts_at ASC
      LIMIT 200`,
    [tenantId, status ?? null],
  );
}

export async function updateAppointmentStatus(
  tenantId: string,
  appointmentId: string,
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show',
) {
  const row = await queryOne<{ id: string; customer_id: string; customer_name: string }>(
    `UPDATE service_appointments SET status = $3
      WHERE id = $1 AND tenant_id = $2 RETURNING id, customer_id, customer_name`,
    [appointmentId, tenantId, status],
  );
  if (!row) throw notFound('APPOINTMENT_NOT_FOUND');
  await query(
    `INSERT INTO customer_notifications (tenant_id, customer_id, user_id, kind, title, body, dedupe_key)
     SELECT $1, c.id, c.user_id, 'appointment_' || $3, $4, $5, $6
       FROM customers c WHERE c.id = $2
     ON CONFLICT DO NOTHING`,
    [
      tenantId,
      row.customer_id,
      status,
      status === 'confirmed' ? 'Appointment confirmed' : `Appointment ${status.replace('_', ' ')}`,
      `Your booking is now ${status.replace('_', ' ')}.`,
      `apt:${appointmentId}:${status}`,
    ],
  );
  return { status };
}

/* ------------------------------------------------------------------ */
/* quote requests                                                      */
/* ------------------------------------------------------------------ */

export async function createQuoteRequest(
  slug: string,
  input: {
    productId?: string | null;
    name: string;
    phone: string;
    email?: string;
    details?: Record<string, string>;
    notes?: string;
    userId?: string | null;
  },
) {
  const ctx = await storeOrThrow(slug);
  let productId: string | null = null;
  let productName: string | null = null;
  if (input.productId) {
    const product = await queryOne<{ id: string; name: string }>(
      `SELECT p.id, p.name FROM storefront_items si
         JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
        WHERE si.tenant_id = $1 AND si.product_id = $2 AND si.is_published = true`,
      [ctx.tenantId, input.productId],
    );
    if (!product) throw notFound('SERVICE_NOT_FOUND');
    productId = product.id;
    productName = product.name;
  }

  const customer = await findOrCreateCustomer(ctx.tenantId, {
    userId: input.userId ?? null,
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
  });
  const reference = `Q-${Date.now().toString(36).toUpperCase()}`;
  const token = randomToken();
  const payload = {
    productName,
    details: input.details ?? {},
    notes: input.notes?.slice(0, 2000) ?? null,
  };
  await query(
    `INSERT INTO quote_requests
       (tenant_id, product_id, customer_id, customer_name, customer_phone, customer_email,
        payload, reference, public_token)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      ctx.tenantId,
      productId,
      customer.id,
      input.name.trim().slice(0, 160),
      input.phone.trim().slice(0, 40),
      input.email?.trim() || null,
      JSON.stringify(payload),
      reference,
      token,
    ],
  );
  await query(
    `INSERT INTO customer_notifications (tenant_id, customer_id, user_id, kind, title, body, dedupe_key)
     VALUES ($1,$2,$3,'quote_received','Quote request received',$4,$5)
     ON CONFLICT DO NOTHING`,
    [ctx.tenantId, customer.id, customer.user_id, `Reference ${reference}`, `quote:${token}`],
  );
  return { token, reference };
}

export async function listQuoteRequests(tenantId: string, status?: string) {
  return query<{
    id: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    reference: string;
    status: string;
    payload: Record<string, unknown>;
    createdAt: string;
  }>(
    `SELECT id, customer_name AS "customerName", customer_phone AS "customerPhone",
            customer_email AS "customerEmail", reference, status, payload, created_at AS "createdAt"
       FROM quote_requests
      WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY created_at DESC LIMIT 200`,
    [tenantId, status ?? null],
  );
}

export async function updateQuoteStatus(
  tenantId: string,
  quoteId: string,
  status: 'new' | 'quoted' | 'accepted' | 'declined',
) {
  const row = await queryOne<{ id: string }>(
    `UPDATE quote_requests SET status = $3 WHERE id = $1 AND tenant_id = $2 RETURNING id`,
    [quoteId, tenantId, status],
  );
  if (!row) throw notFound('QUOTE_NOT_FOUND');
  return { status };
}

export async function storeAddresses(slug: string, userId: string) {
  const ctx = await storeOrThrow(slug);
  return customerAddresses(userId, ctx.tenantId);
}

export async function storeFavorites(slug: string, userId: string) {
  const ctx = await storeOrThrow(slug);
  return customerFavorites(userId, ctx.tenantId);
}

export async function storeSetFavorite(slug: string, userId: string, productId: string, favorite: boolean) {
  const ctx = await storeOrThrow(slug);
  return setFavorite(userId, ctx.tenantId, productId, favorite);
}

/** Resolves a public store or reports its new address. */
export async function loadStore(slug: string): Promise<StoreContext> {
  return storeOrThrow(slug);
}

/** Binds a signed-in shopper's cart to their tenant-scoped customer row. */
export async function cartCustomerId(ctx: StoreContext, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const row = await queryOne<{ id: string }>(
    'SELECT id FROM customers WHERE tenant_id = $1 AND user_id = $2',
    [ctx.tenantId, userId],
  );
  return row?.id ?? null;
}

export { getSale };
