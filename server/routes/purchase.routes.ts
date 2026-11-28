import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { PAYMENT_METHODS } from '../../shared/permissions';
import { createPurchaseReceipt, listPurchaseReceipts } from '../services/purchasing';

export const purchaseRoutes = Router();
purchaseRoutes.use(requireAuth, resolveTenant);

const purchaseSchema = z.object({
  supplierId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  currency: z.string().min(3).max(3).optional(),
  paidAmount: z.string().max(24).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  dueDate: z.string().max(10).optional(),
  note: z.string().max(500).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: z.string().min(1).max(24),
        unitCost: z.string().min(1).max(24),
      }),
    )
    .min(1)
    .max(200),
});

purchaseRoutes.get(
  '/purchases',
  requirePermission('purchases:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listPurchaseReceipts(tenant.id, Number(req.query.limit ?? 50)) });
  }),
);

purchaseRoutes.post(
  '/purchases',
  requirePermission('purchases:write'),
  handler(async (req, res) => {
    const body = parseBody(purchaseSchema, req.body);
    const { tenant } = auth(req);
    const result = await createPurchaseReceipt({
      tenantId: tenant.id,
      tenant,
      actorUserId: req.auth!.user.id,
      input: body,
    });
    res.status(201).json(result);
  }),
);
