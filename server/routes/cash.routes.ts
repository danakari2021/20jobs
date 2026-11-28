import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import {
  addSessionMovement,
  closeSession,
  currentSession,
  listSessions,
  openSession,
  sessionDetail,
} from '../services/cash';

export const cashRoutes = Router();
cashRoutes.use(requireAuth, resolveTenant);

cashRoutes.get(
  '/cash/sessions/current',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    res.json(await currentSession(tenant.id, branchId));
  }),
);

cashRoutes.get(
  '/cash/sessions',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listSessions(tenant.id, Number(req.query.limit ?? 25)) });
  }),
);

cashRoutes.get(
  '/cash/sessions/:id',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(await sessionDetail(tenant.id, String(req.params.id)));
  }),
);

cashRoutes.post(
  '/cash/sessions/open',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        branchId: z.string().uuid(),
        registerName: z.string().trim().max(60).optional(),
        openingCash: z.string().max(24).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    const result = await openSession(tenant.id, tenant, req.auth!.user.id, body);
    res.status(201).json(result);
  }),
);

cashRoutes.post(
  '/cash/sessions/:id/close',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        countedCash: z.string().min(1).max(24),
        note: z.string().max(500).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    res.json(await closeSession(tenant.id, tenant, req.auth!.user.id, String(req.params.id), body));
  }),
);

cashRoutes.post(
  '/cash/sessions/:id/movements',
  requirePermission('cash:operate'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        kind: z.enum(['cash_in', 'cash_out']),
        amount: z.string().min(1).max(24),
        note: z.string().max(240).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    res.json(await addSessionMovement(tenant.id, tenant, req.auth!.user.id, String(req.params.id), body));
  }),
);
