import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { createSale, getSale, listSales, voidSale } from '../services/sales';
import { PAYMENT_METHODS } from '../../shared/permissions';

export const salesRoutes = Router();
salesRoutes.use(requireAuth, resolveTenant);

const saleSchema = z.object({
  currency: z.string().min(3).max(3).optional(),
  branchId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  customerName: z.string().trim().max(160).optional(),
  idempotencyKey: z.string().min(8).max(80).optional(),
  note: z.string().max(500).optional(),
  discount: z.string().max(24).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: z.string().min(1).max(24),
        discount: z.string().max(24).optional(),
        unitPrice: z.string().max(24).optional(),
      }),
    )
    .min(1),
  payments: z
    .array(
      z.object({
        method: z.enum(PAYMENT_METHODS),
        amount: z.string().min(1).max(24),
        reference: z.string().max(120).optional(),
      }),
    )
    .max(10)
    .default([]),
});

salesRoutes.post(
  '/sales',
  requirePermission('sales:create'),
  handler(async (req, res) => {
    const body = parseBody(saleSchema, req.body);
    const { tenant, membership } = auth(req);
    const result = await createSale({
      tenantId: tenant.id,
      tenant,
      actorUserId: req.auth!.user.id,
      role: membership.role,
      input: body,
    });
    const sale = await getSale(tenant.id, result.saleId);
    res.status(201).json({ sale, changeMinor: result.changeMinor, number: result.number });
  }),
);

salesRoutes.get(
  '/sales',
  requirePermission('sales:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(
      await listSales(tenant.id, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
        page: Number(req.query.page ?? 1),
        pageSize: Number(req.query.pageSize ?? 50),
      }),
    );
  }),
);

salesRoutes.get(
  '/sales/:id',
  requirePermission('sales:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ sale: await getSale(tenant.id, String(req.params.id)) });
  }),
);

salesRoutes.post(
  '/sales/:id/void',
  requirePermission('sales:void'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(await voidSale(tenant.id, req.auth!.user.id, String(req.params.id)));
  }),
);
