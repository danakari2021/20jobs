/**
 * Public storefront API. No tenant header and no session are required to
 * browse; every response is an explicitly whitelisted read model. Checkout and
 * booking are server-authoritative and rate limited.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { HttpError, handler, parseBody } from '../lib/http';
import { rateLimit } from '../lib/audit';
import { requireAuth } from '../middleware/auth';
import {
  addCartItem,
  cartCustomerId,
  checkout,
  clearCart,
  createAppointment,
  createQuoteRequest,
  getCart,
  getOrderByToken,
  loadStore,
  removeCartItem,
  requestCancellation,
  setCartOptions,
  storeAddresses,
  storeFavorites,
  storeSetFavorite,
  updateCartItem,
} from '../services/commerce';
import {
  publicCatalog,
  publicProduct,
  publicPromotions,
  publicStaff,
  publicStore,
} from '../services/storefront';
import { STORE_PAYMENT_METHODS } from '../../shared/storefront';

export const storeRoutes = Router();

function cartToken(req: Request): string | null {
  const value = req.header('x-cart-token');
  return value && value.length >= 10 && value.length <= 100 ? value : null;
}

function shopperId(req: Request): string | null {
  return req.auth?.user.id ?? null;
}

function limited(req: Request, scope: string, limit = 30): void {
  if (!rateLimit(`${scope}:${req.ip ?? 'unknown'}`, limit, 60_000)) {
    throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts — please wait a moment');
  }
}

storeRoutes.get(
  '/store/:slug',
  handler(async (req, res) => {
    const store = await publicStore(String(req.params.slug));
    if ('redirectTo' in store) {
      res.json({ redirectTo: store.redirectTo });
      return;
    }
    const ctx = await loadStore(store.slug);
    const [promotions, staff] = await Promise.all([
      publicPromotions(ctx.tenantId),
      store.modes.includes('SERVICE_BOOKING') ? publicStaff(ctx.tenantId) : Promise.resolve([]),
    ]);
    res.json({ store, promotions, staff });
  }),
);

storeRoutes.get(
  '/store/:slug/catalog',
  handler(async (req, res) => {
    const result = await publicCatalog(String(req.params.slug), {
      categoryId: typeof req.query.category === 'string' ? req.query.category : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      kind: req.query.kind === 'service' ? 'service' : req.query.kind === 'product' ? 'product' : undefined,
      featured: req.query.featured === '1',
      sort: req.query.sort === 'popular' ? 'popular' : req.query.sort === 'new' ? 'new' : undefined,
      page: Number(req.query.page ?? 1),
      limit: Number(req.query.limit ?? 60),
    });
    res.json(result);
  }),
);

storeRoutes.get(
  '/store/:slug/products/:productId',
  handler(async (req, res) => {
    res.json(await publicProduct(String(req.params.slug), String(req.params.productId)));
  }),
);

storeRoutes.get(
  '/store/:slug/order/:token',
  handler(async (req, res) => {
    res.json({ order: await getOrderByToken(String(req.params.token)) });
  }),
);

storeRoutes.post(
  '/store/:slug/order/:token/cancel',
  handler(async (req, res) => {
    limited(req, 'cancel', 10);
    const body = parseBody(z.object({ reason: z.string().max(500).optional() }), req.body ?? {});
    res.json(await requestCancellation(String(req.params.token), body.reason));
  }),
);

/* ------------------------------- cart -------------------------------- */

async function cartContext(req: Request) {
  const ctx = await loadStore(String(req.params.slug));
  const customerId = await cartCustomerId(ctx, shopperId(req));
  return { ctx, customerId, token: cartToken(req) };
}

storeRoutes.get(
  '/store/:slug/cart',
  handler(async (req, res) => {
    const { ctx, customerId, token } = await cartContext(req);
    res.json({ cart: await getCart(ctx, token, customerId) });
  }),
);

storeRoutes.post(
  '/store/:slug/cart/items',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        productId: z.string().uuid(),
        qty: z.string().min(1).max(24),
        note: z.string().max(300).optional(),
      }),
      req.body,
    );
    const { ctx, customerId, token } = await cartContext(req);
    res.status(201).json({ cart: await addCartItem(ctx, token, customerId, body) });
  }),
);

storeRoutes.patch(
  '/store/:slug/cart/items/:itemId',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ qty: z.string().min(1).max(24).optional(), note: z.string().max(300).nullable().optional() }),
      req.body,
    );
    const { ctx, customerId, token } = await cartContext(req);
    res.json({ cart: await updateCartItem(ctx, token, customerId, String(req.params.itemId), body) });
  }),
);

storeRoutes.delete(
  '/store/:slug/cart/items/:itemId',
  handler(async (req, res) => {
    const { ctx, customerId, token } = await cartContext(req);
    res.json({ cart: await removeCartItem(ctx, token, customerId, String(req.params.itemId)) });
  }),
);

storeRoutes.delete(
  '/store/:slug/cart',
  handler(async (req, res) => {
    const { ctx, customerId, token } = await cartContext(req);
    res.json({ cart: await clearCart(ctx, token, customerId) });
  }),
);

storeRoutes.patch(
  '/store/:slug/cart',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        couponCode: z.string().max(24).nullable().optional(),
        fulfillmentMode: z.enum(['pickup', 'delivery']).optional(),
        zoneId: z.string().max(60).nullable().optional(),
        currency: z.string().max(3).optional(),
      }),
      req.body,
    );
    const { ctx, customerId, token } = await cartContext(req);
    res.json({ cart: await setCartOptions(ctx, token, customerId, body) });
  }),
);

/* ----------------------------- checkout ------------------------------ */

storeRoutes.post(
  '/store/:slug/checkout',
  handler(async (req, res) => {
    limited(req, 'checkout', 20);
    const body = parseBody(
      z.object({
        guest: z
          .object({
            name: z.string().max(160).optional(),
            phone: z.string().max(40).optional(),
            email: z.string().max(200).optional(),
          })
          .optional(),
        fulfillmentMode: z.enum(['pickup', 'delivery']),
        zoneId: z.string().max(60).nullable().optional(),
        address: z.record(z.string(), z.string().max(300)).nullable().optional(),
        paymentMethod: z.enum(STORE_PAYMENT_METHODS.map((method) => method.key) as [string, ...string[]]),
        notes: z.string().max(1000).optional(),
        acceptPriceChanges: z.boolean().optional(),
        idempotencyKey: z.string().min(8).max(80),
      }),
      req.body,
    );
    const user = req.auth?.user ?? null;
    const result = await checkout({
      slug: String(req.params.slug),
      cartToken: cartToken(req),
      user: user ? { id: user.id, email: user.email, fullName: user.fullName } : null,
      input: body as never,
    });
    res.status(201).json(result);
  }),
);

/* --------------------------- booking & quotes ------------------------ */

storeRoutes.post(
  '/store/:slug/appointments',
  handler(async (req, res) => {
    limited(req, 'appointment', 20);
    const body = parseBody(
      z.object({
        productId: z.string().uuid(),
        name: z.string().trim().min(1).max(160),
        phone: z.string().trim().min(4).max(40),
        email: z.string().max(200).optional(),
        staffId: z.string().uuid().nullable().optional(),
        startsAt: z.string().min(10).max(40),
        notes: z.string().max(1000).optional(),
      }),
      req.body,
    );
    const result = await createAppointment(String(req.params.slug), {
      ...body,
      userId: shopperId(req),
    });
    res.status(201).json(result);
  }),
);

storeRoutes.post(
  '/store/:slug/quotes',
  handler(async (req, res) => {
    limited(req, 'quote', 20);
    const body = parseBody(
      z.object({
        productId: z.string().uuid().nullable().optional(),
        name: z.string().trim().min(1).max(160),
        phone: z.string().trim().min(4).max(40),
        email: z.string().max(200).optional(),
        details: z.record(z.string(), z.string().max(500)).optional(),
        notes: z.string().max(2000).optional(),
      }),
      req.body,
    );
    const result = await createQuoteRequest(String(req.params.slug), {
      ...body,
      userId: shopperId(req),
    });
    res.status(201).json(result);
  }),
);

/* -------------------- signed-in shopper data ------------------------- */

storeRoutes.get(
  '/store/:slug/addresses',
  requireAuth,
  handler(async (req, res) => {
    res.json(await storeAddresses(String(req.params.slug), shopperId(req)!));
  }),
);

storeRoutes.get(
  '/store/:slug/favorites',
  requireAuth,
  handler(async (req, res) => {
    res.json(await storeFavorites(String(req.params.slug), shopperId(req)!));
  }),
);

storeRoutes.post(
  '/store/:slug/favorites',
  requireAuth,
  handler(async (req, res) => {
    const body = parseBody(z.object({ productId: z.string().uuid(), favorite: z.boolean() }), req.body);
    res.json(await storeSetFavorite(String(req.params.slug), shopperId(req)!, body.productId, body.favorite));
  }),
);
