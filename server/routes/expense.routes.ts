import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { PAYMENT_METHODS } from '../../shared/permissions';
import { createExpense, expenseSummary, listExpenses } from '../services/expenses';

export const expenseRoutes = Router();
expenseRoutes.use(requireAuth, resolveTenant);

const expenseSchema = z.object({
  branchId: z.string().uuid().optional(),
  category: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300),
  amount: z.string().min(1).max(24),
  currency: z.string().min(3).max(3).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  spentAt: z.string().max(10).optional(),
  note: z.string().max(500).optional(),
});

expenseRoutes.get(
  '/expenses',
  requirePermission('expenses:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listExpenses(tenant.id, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        limit: Number(req.query.limit ?? 100),
      }),
    });
  }),
);

expenseRoutes.get(
  '/expenses/summary',
  requirePermission('expenses:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await expenseSummary(tenant.id, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      }),
    });
  }),
);

expenseRoutes.post(
  '/expenses',
  requirePermission('expenses:write'),
  handler(async (req, res) => {
    const body = parseBody(expenseSchema, req.body);
    const { tenant } = auth(req);
    const result = await createExpense({
      tenantId: tenant.id,
      tenant,
      actorUserId: req.auth!.user.id,
      input: body,
    });
    res.status(201).json(result);
  }),
);
