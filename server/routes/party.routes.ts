import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody, badRequest } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { PAYMENT_METHODS } from '../../shared/permissions';
import {
  aging,
  createParty,
  listParties,
  partyLedger,
  recordPartyPayment,
  updateParty,
  type PartyType,
} from '../services/parties';

export const partyRoutes = Router();
partyRoutes.use(requireAuth, resolveTenant);

const partySchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().max(160).nullable().optional(),
  address: z.string().trim().max(400).nullable().optional(),
  creditLimit: z.string().max(24).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const patchSchema = partySchema.partial().extend({ isActive: z.boolean().optional() });

function parseType(value: unknown): PartyType {
  if (value === 'customer' || value === 'supplier') return value;
  throw badRequest('INVALID_PARTY_TYPE', 'Party type must be customer or supplier');
}

partyRoutes.get(
  '/customers',
  requirePermission('customers:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listParties(tenant.id, 'customer', typeof req.query.search === 'string' ? req.query.search : undefined),
    });
  }),
);

partyRoutes.post(
  '/customers',
  requirePermission('customers:write'),
  handler(async (req, res) => {
    const body = parseBody(partySchema, req.body);
    const { tenant } = auth(req);
    res.status(201).json(await createParty(tenant.id, tenant, req.auth!.user.id, 'customer', body));
  }),
);

partyRoutes.patch(
  '/customers/:id',
  requirePermission('customers:write'),
  handler(async (req, res) => {
    const body = parseBody(patchSchema, req.body);
    const { tenant } = auth(req);
    res.json(await updateParty(tenant.id, req.auth!.user.id, 'customer', String(req.params.id), body));
  }),
);

partyRoutes.get(
  '/suppliers',
  requirePermission('suppliers:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({
      items: await listParties(tenant.id, 'supplier', typeof req.query.search === 'string' ? req.query.search : undefined),
    });
  }),
);

partyRoutes.post(
  '/suppliers',
  requirePermission('suppliers:write'),
  handler(async (req, res) => {
    const body = parseBody(partySchema, req.body);
    const { tenant } = auth(req);
    res.status(201).json(await createParty(tenant.id, tenant, req.auth!.user.id, 'supplier', body));
  }),
);

partyRoutes.patch(
  '/suppliers/:id',
  requirePermission('suppliers:write'),
  handler(async (req, res) => {
    const body = parseBody(patchSchema, req.body);
    const { tenant } = auth(req);
    res.json(await updateParty(tenant.id, req.auth!.user.id, 'supplier', String(req.params.id), body));
  }),
);

partyRoutes.get(
  '/parties/aging',
  requirePermission('finance:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const type = parseType(req.query.type);
    res.json({ type, items: await aging(tenant.id, type) });
  }),
);

partyRoutes.get(
  '/parties/:type/:id/ledger',
  requirePermission('finance:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const type = parseType(req.params.type);
    res.json(await partyLedger(tenant.id, type, String(req.params.id)));
  }),
);

partyRoutes.post(
  '/parties/payments',
  requirePermission('finance:write'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        partyType: z.enum(['customer', 'supplier']),
        partyId: z.string().uuid(),
        amount: z.string().min(1).max(24),
        currency: z.string().min(3).max(3).optional(),
        method: z.enum(PAYMENT_METHODS).optional(),
        branchId: z.string().uuid().optional(),
        note: z.string().max(500).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    res.status(201).json(
      await recordPartyPayment({
        tenantId: tenant.id,
        tenant,
        actorUserId: req.auth!.user.id,
        input: body,
      }),
    );
  }),
);
