/**
 * Customer web app API. Requires a signed-in identity but no business
 * membership: access is checked against the customer rows linked to the user,
 * so one account never sees another customer's orders or addresses.
 */
import { Router } from 'express';
import { z } from 'zod';
import { conflict, handler, parseBody } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import {
  createSupportRequest,
  customerAddresses,
  customerBusinesses,
  customerFavorites,
  customerNotifications,
  customerOrderDetail,
  customerOrders,
  customerSupportRequests,
  deleteCustomerAddress,
  markNotificationsRead,
  saveCustomerAddress,
  setFavorite,
  updateCustomerProfile,
} from '../services/customerPortal';
import { updateOrderStatus } from '../services/commerce';

export const customerRoutes = Router();
customerRoutes.use(requireAuth);

const userId = (req: { auth?: { user: { id: string } } }) => req.auth!.user.id;
const tenantParam = z.string().uuid();

customerRoutes.get(
  '/businesses',
  handler(async (req, res) => {
    res.json({ items: await customerBusinesses(userId(req)) });
  }),
);

customerRoutes.get(
  '/orders',
  handler(async (req, res) => {
    const tenantId = typeof req.query.tenantId === 'string' ? tenantParam.parse(req.query.tenantId) : undefined;
    res.json({ items: await customerOrders(userId(req), tenantId) });
  }),
);

customerRoutes.get(
  '/orders/:id',
  handler(async (req, res) => {
    res.json({ order: await customerOrderDetail(userId(req), String(req.params.id)) });
  }),
);

customerRoutes.post(
  '/orders/:id/cancel',
  handler(async (req, res) => {
    const body = parseBody(z.object({ reason: z.string().max(500).optional() }), req.body ?? {});
    const order = await customerOrderDetail(userId(req), String(req.params.id));
    if (!order.canCancel) throw conflict('CANCEL_WINDOW_CLOSED', 'This order can no longer be cancelled');
    await updateOrderStatus(
      order.tenantId,
      { userId: userId(req), kind: 'customer' },
      order.id,
      'cancelled',
      body.reason ?? 'Cancelled by the customer',
    );
    res.json({ ok: true });
  }),
);

customerRoutes.get(
  '/favorites',
  handler(async (req, res) => {
    const tenantId = typeof req.query.tenantId === 'string' ? tenantParam.parse(req.query.tenantId) : undefined;
    res.json({ items: await customerFavorites(userId(req), tenantId) });
  }),
);

customerRoutes.post(
  '/favorites',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ tenantId: tenantParam, productId: z.string().uuid(), favorite: z.boolean() }),
      req.body,
    );
    res.json(await setFavorite(userId(req), body.tenantId, body.productId, body.favorite));
  }),
);

customerRoutes.get(
  '/addresses',
  handler(async (req, res) => {
    const tenantId = tenantParam.parse(String(req.query.tenantId ?? ''));
    res.json({ items: await customerAddresses(userId(req), tenantId) });
  }),
);

const addressSchema = z.object({
  tenantId: tenantParam,
  label: z.string().max(60).nullable().optional(),
  country: z.string().max(80).nullable().optional(),
  province: z.string().max(80).nullable().optional(),
  city: z.string().max(80).nullable().optional(),
  district: z.string().max(80).nullable().optional(),
  street: z.string().max(200).nullable().optional(),
  building: z.string().max(60).nullable().optional(),
  apartment: z.string().max(60).nullable().optional(),
  landmark: z.string().max(200).nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  instructions: z.string().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
});

customerRoutes.post(
  '/addresses',
  handler(async (req, res) => {
    const body = parseBody(addressSchema, req.body);
    const { tenantId, ...input } = body;
    res.status(201).json(await saveCustomerAddress(userId(req), tenantId, null, input));
  }),
);

customerRoutes.patch(
  '/addresses/:id',
  handler(async (req, res) => {
    const body = parseBody(addressSchema, req.body);
    const { tenantId, ...input } = body;
    res.json(await saveCustomerAddress(userId(req), tenantId, String(req.params.id), input));
  }),
);

customerRoutes.delete(
  '/addresses/:id',
  handler(async (req, res) => {
    const tenantId = tenantParam.parse(String(req.query.tenantId ?? ''));
    res.json(await deleteCustomerAddress(userId(req), tenantId, String(req.params.id)));
  }),
);

customerRoutes.get(
  '/notifications',
  handler(async (req, res) => {
    res.json({ items: await customerNotifications(userId(req), req.query.unread === '1') });
  }),
);

customerRoutes.post(
  '/notifications/read',
  handler(async (req, res) => {
    const body = parseBody(z.object({ id: z.string().uuid().optional() }), req.body ?? {});
    res.json(await markNotificationsRead(userId(req), body.id));
  }),
);

customerRoutes.get(
  '/support',
  handler(async (req, res) => {
    res.json({ items: await customerSupportRequests(userId(req)) });
  }),
);

customerRoutes.post(
  '/support',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        tenantId: tenantParam,
        subject: z.string().trim().min(2).max(160),
        message: z.string().trim().min(2).max(4000),
        saleId: z.string().uuid().nullable().optional(),
      }),
      req.body,
    );
    const { tenantId, ...input } = body;
    res.status(201).json(await createSupportRequest(userId(req), tenantId, input));
  }),
);

customerRoutes.patch(
  '/profile',
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ fullName: z.string().trim().min(2).max(160).optional(), phone: z.string().max(40).optional() }),
      req.body,
    );
    res.json(await updateCustomerProfile(userId(req), body));
  }),
);
