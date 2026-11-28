import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { auth, requireAuth, requirePermission, resolveTenant } from '../middleware/auth';
import {
  changeStoreSlug,
  deletePromotion,
  getStorefront,
  listPromotions,
  listStoreProducts,
  previewStore,
  savePromotion,
  setEnabled,
  setPublished,
  setStoreProduct,
  storefrontOverview,
  updateStorefront,
  type StorefrontSettingsInput,
} from '../services/storefront';
import {
  collectOrderPayment,
  listAppointments,
  listOnlineOrders,
  listQuoteRequests,
  updateAppointmentStatus,
  updateOrderStatus,
  updateQuoteStatus,
} from '../services/commerce';
import { getSale } from '../services/sales';
import { ORDER_STATUSES } from '../../shared/storefront';
import { notFound } from '../lib/http';

export const storefrontRoutes = Router();
storefrontRoutes.use(requireAuth, resolveTenant);

storefrontRoutes.get(
  '/',
  requirePermission('storefront:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const [settings, overview] = await Promise.all([getStorefront(tenant), storefrontOverview(tenant.id)]);
    res.json({
      settings,
      overview,
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        baseCurrency: tenant.base_currency,
        currencies: tenant.currencies,
        industryKey: tenant.industry_key,
        locale: tenant.locale,
      },
    });
  }),
);

const settingsSchema = z.object({
  storeName: z.string().trim().min(1).max(160).optional(),
  tagline: z.string().max(240).optional(),
  description: z.string().max(4000).optional(),
  logoUrl: z.string().max(600).nullable().optional(),
  coverUrl: z.string().max(600).nullable().optional(),
  contactPhone: z.string().max(40).nullable().optional(),
  contactEmail: z.string().max(200).nullable().optional(),
  address: z.string().max(300).nullable().optional(),
  accent: z.string().max(7).nullable().optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  languages: z.array(z.string().max(3)).optional(),
  currencies: z.array(z.string().max(3)).optional(),
  layout: z.enum(['grid', 'list']).optional(),
  sections: z.array(z.object({ key: z.string(), visible: z.boolean() })).optional(),
  announcement: z.string().max(240).nullable().optional(),
  orderingEnabled: z.boolean().optional(),
  showExactStock: z.boolean().optional(),
  hideOutOfStock: z.boolean().optional(),
  guestCheckout: z.boolean().optional(),
  customerRegistration: z.enum(['open', 'approval', 'closed']).optional(),
  paymentMethods: z.array(z.string().max(30)).optional(),
  paymentInstructions: z.record(z.string(), z.string().max(500)).optional(),
  fulfillment: z.record(z.string(), z.unknown()).optional(),
  policies: z
    .object({
      returns: z.string().max(4000),
      privacy: z.string().max(4000),
      terms: z.string().max(4000),
    })
    .optional(),
  seoTitle: z.string().max(200).nullable().optional(),
  seoDescription: z.string().max(400).nullable().optional(),
  workingHours: z.record(z.string(), z.string().max(60)).optional(),
});

storefrontRoutes.put(
  '/',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(settingsSchema, req.body);
    const { tenant } = auth(req);
    const settings = await updateStorefront(tenant, req.auth!.user.id, body as StorefrontSettingsInput);
    res.json({ settings });
  }),
);

storefrontRoutes.post(
  '/slug',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ slug: z.string().trim().min(3).max(40) }), req.body);
    const { tenant } = auth(req);
    res.json(await changeStoreSlug(tenant.id, req.auth!.user.id, body.slug));
  }),
);

storefrontRoutes.post(
  '/publish',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ published: z.boolean() }), req.body);
    const { tenant } = auth(req);
    res.json(await setPublished(tenant.id, req.auth!.user.id, body.published));
  }),
);

storefrontRoutes.post(
  '/enable',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ enabled: z.boolean() }), req.body);
    const { tenant } = auth(req);
    res.json(await setEnabled(tenant.id, req.auth!.user.id, body.enabled));
  }),
);

storefrontRoutes.get(
  '/preview',
  requirePermission('storefront:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ store: await previewStore(tenant) });
  }),
);

storefrontRoutes.get(
  '/products',
  requirePermission('storefront:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listStoreProducts(tenant.id) });
  }),
);

storefrontRoutes.patch(
  '/products/:id',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        isPublished: z.boolean().optional(),
        isFeatured: z.boolean().optional(),
        badge: z.string().max(40).nullable().optional(),
        imageUrl: z.string().max(600).nullable().optional(),
        publicDescription: z.string().max(2000).nullable().optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    res.json(await setStoreProduct(tenant.id, req.auth!.user.id, String(req.params.id), body));
  }),
);

storefrontRoutes.get(
  '/promotions',
  requirePermission('storefront:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listPromotions(tenant.id) });
  }),
);

const promotionSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  subtitle: z.string().max(240).nullable().optional(),
  body: z.string().max(1000).nullable().optional(),
  imageUrl: z.string().max(600).nullable().optional(),
  code: z.string().max(24).nullable().optional(),
  kind: z.enum(['banner', 'percent', 'amount', 'free_delivery']).optional(),
  valueBp: z.number().int().min(0).max(10000).optional(),
  value: z.string().max(24).optional(),
  minOrder: z.string().max(24).optional(),
  startsAt: z.string().max(40).nullable().optional(),
  endsAt: z.string().max(40).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

storefrontRoutes.post(
  '/promotions',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(promotionSchema, req.body);
    const { tenant } = auth(req);
    res.status(201).json(await savePromotion(tenant, req.auth!.user.id, null, body));
  }),
);

storefrontRoutes.patch(
  '/promotions/:id',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const body = parseBody(promotionSchema, req.body);
    const { tenant } = auth(req);
    res.json(await savePromotion(tenant, req.auth!.user.id, String(req.params.id), body));
  }),
);

storefrontRoutes.delete(
  '/promotions/:id',
  requirePermission('storefront:manage'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(await deletePromotion(tenant.id, String(req.params.id)));
  }),
);

storefrontRoutes.get(
  '/orders',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listOnlineOrders(tenant.id, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      }),
    });
  }),
);

storefrontRoutes.get(
  '/orders/:id',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const sale = await getSale(tenant.id, String(req.params.id));
    if (sale.sourceChannel === 'POS') throw notFound('ORDER_NOT_FOUND');
    res.json({ order: sale });
  }),
);

storefrontRoutes.post(
  '/orders/:id/status',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ status: z.enum(ORDER_STATUSES), note: z.string().max(500).optional() }),
      req.body,
    );
    const { tenant } = auth(req);
    res.json(
      await updateOrderStatus(
        tenant.id,
        { userId: req.auth!.user.id, kind: 'staff' },
        String(req.params.id),
        body.status,
        body.note,
      ),
    );
  }),
);

storefrontRoutes.post(
  '/orders/:id/collect',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ method: z.enum(['cash', 'card', 'transfer']) }), req.body);
    const { tenant } = auth(req);
    res.json(await collectOrderPayment(tenant.id, req.auth!.user.id, String(req.params.id), body.method));
  }),
);

storefrontRoutes.get(
  '/appointments',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listAppointments(tenant.id, typeof req.query.status === 'string' ? req.query.status : undefined),
    });
  }),
);

storefrontRoutes.patch(
  '/appointments/:id',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ status: z.enum(['confirmed', 'completed', 'cancelled', 'no_show']) }),
      req.body,
    );
    const { tenant } = auth(req);
    res.json(await updateAppointmentStatus(tenant.id, String(req.params.id), body.status));
  }),
);

storefrontRoutes.get(
  '/quotes',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listQuoteRequests(tenant.id, typeof req.query.status === 'string' ? req.query.status : undefined),
    });
  }),
);

storefrontRoutes.patch(
  '/quotes/:id',
  requirePermission('storefront:orders'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ status: z.enum(['new', 'quoted', 'accepted', 'declined']) }), req.body);
    const { tenant } = auth(req);
    res.json(await updateQuoteStatus(tenant.id, String(req.params.id), body.status));
  }),
);
