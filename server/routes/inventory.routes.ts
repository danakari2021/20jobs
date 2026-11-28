import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { adjustStock, listLevels, listMovements } from '../services/inventory';

export const inventoryRoutes = Router();
inventoryRoutes.use(requireAuth, resolveTenant);

inventoryRoutes.get(
  '/inventory/levels',
  requirePermission('inventory:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined;
    res.json({ items: await listLevels(tenant.id, warehouseId) });
  }),
);

inventoryRoutes.get(
  '/inventory/movements',
  requirePermission('inventory:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listMovements(tenant.id, {
        productId: typeof req.query.productId === 'string' ? req.query.productId : undefined,
        limit: Number(req.query.limit ?? 100),
      }),
    });
  }),
);

inventoryRoutes.post(
  '/inventory/adjust',
  requirePermission('inventory:adjust'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        warehouseId: z.string().uuid(),
        productId: z.string().uuid(),
        qty: z.string().min(1).max(24),
        note: z.string().max(240).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    const result = await adjustStock(tenant.id, req.auth!.user.id, body);
    res.json(result);
  }),
);
