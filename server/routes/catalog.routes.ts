import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import {
  archiveProduct,
  createCategory,
  createProduct,
  getProduct,
  listCategories,
  listProducts,
  updateProduct,
} from '../services/catalog';

export const catalogRoutes = Router();
catalogRoutes.use(requireAuth, resolveTenant);

const productSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  kind: z.enum(['product', 'service']).optional(),
  description: z.string().max(2000).nullable().optional(),
  sku: z.string().trim().max(60).nullable().optional(),
  barcode: z.string().trim().max(60).nullable().optional(),
  unit: z.string().trim().max(24).optional(),
  price: z.string().max(24).optional(),
  cost: z.string().max(24).optional(),
  taxRateBp: z.number().int().min(0).max(10000).optional(),
  trackInventory: z.boolean().optional(),
  reorderPoint: z.string().max(24).optional(),
  isActive: z.boolean().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
});

catalogRoutes.get(
  '/products',
  requirePermission('products:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const result = await listProducts(tenant.id, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined,
      warehouseId: typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined,
      includeInactive: req.query.includeInactive === 'true',
      page: Number(req.query.page ?? 1),
      pageSize: Number(req.query.pageSize ?? 100),
    });
    res.json(result);
  }),
);

catalogRoutes.post(
  '/products',
  requirePermission('products:write'),
  handler(async (req, res) => {
    const body = parseBody(productSchema, req.body);
    const { tenant } = auth(req);
    const product = await createProduct(tenant.id, tenant, req.auth!.user.id, body);
    res.status(201).json({ product });
  }),
);

catalogRoutes.get(
  '/products/:id',
  requirePermission('products:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ product: await getProduct(tenant.id, String(req.params.id)) });
  }),
);

catalogRoutes.patch(
  '/products/:id',
  requirePermission('products:write'),
  handler(async (req, res) => {
    const body = parseBody(productSchema, req.body);
    const { tenant } = auth(req);
    const product = await updateProduct(tenant.id, tenant, req.auth!.user.id, String(req.params.id), body);
    res.json({ product });
  }),
);

catalogRoutes.delete(
  '/products/:id',
  requirePermission('products:write'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(await archiveProduct(tenant.id, req.auth!.user.id, String(req.params.id)));
  }),
);

catalogRoutes.get(
  '/categories',
  requirePermission('products:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listCategories(tenant.id) });
  }),
);

catalogRoutes.post(
  '/categories',
  requirePermission('products:write'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().uuid().nullable().optional() }),
      req.body,
    );
    const { tenant } = auth(req);
    res.status(201).json({ category: await createCategory(tenant.id, body.name, body.parentId) });
  }),
);
