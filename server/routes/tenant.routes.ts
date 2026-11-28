import { Router } from 'express';
import { z } from 'zod';
import { handler, parseBody } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { pool } from '../db/pool';
import {
  addExchangeRate,
  createTenant,
  exchangeRates,
  inviteMember,
  listBranches,
  listMembers,
  listMemberships,
  updateMemberRole,
  updateTenant,
  type TenantRow,
} from '../services/tenants';
import { auditTrail } from '../services/reports';

export const tenantRoutes = Router();
tenantRoutes.use(requireAuth);

export function tenantDto(tenant: TenantRow) {
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    legalName: tenant.legal_name,
    industryKey: tenant.industry_key,
    country: tenant.country,
    timezone: tenant.timezone,
    locale: tenant.locale,
    baseCurrency: tenant.base_currency,
    currencies: tenant.currencies,
    taxRateBp: tenant.tax_rate_bp,
    invoicePrefix: tenant.invoice_prefix,
    paymentMethods: tenant.payment_methods,
    deliveryEnabled: tenant.delivery_enabled,
    branding: tenant.branding ?? {},
    settings: tenant.settings ?? {},
    status: tenant.status,
    onboardingComplete: tenant.onboarding_complete,
    createdAt: tenant.created_at,
  };
}

const branchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().max(12).optional(),
  address: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(40).optional(),
  warehouses: z
    .array(z.object({ name: z.string().trim().min(1).max(120), code: z.string().trim().max(12).optional() }))
    .optional(),
});

const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  legalName: z.string().trim().max(160).optional(),
  industryKey: z.string().min(1),
  country: z.string().trim().min(2).max(2),
  timezone: z.string().trim().min(1).max(60),
  locale: z.string().trim().min(2).max(3),
  baseCurrency: z.string().trim().min(3).max(3),
  currencies: z.array(z.string().trim().min(3).max(3)).default([]),
  taxRateBp: z.number().int().min(0).max(10000).optional(),
  invoicePrefix: z.string().trim().max(8).optional(),
  paymentMethods: z.array(z.string()).min(1),
  deliveryEnabled: z.boolean().optional(),
  branches: z.array(branchSchema).max(20).optional(),
  starterCatalog: z.boolean().optional(),
  staff: z
    .array(
      z.object({
        email: z.string().trim().min(3).max(200),
        fullName: z.string().trim().max(120).optional(),
        role: z.string().min(1),
      }),
    )
    .max(50)
    .optional(),
});

tenantRoutes.get(
  '/',
  handler(async (req, res) => {
    const memberships = await listMemberships(req.auth!.user.id);
    res.json({
      items: memberships.map((m) => ({
        id: m.id,
        tenantId: m.tenant_id,
        role: m.role,
        branchId: m.branch_id,
        tenantName: m.tenant_name,
        tenantSlug: m.tenant_slug,
        industryKey: m.industry_key,
        baseCurrency: m.base_currency,
        locale: m.locale,
      })),
    });
  }),
);

tenantRoutes.post(
  '/',
  handler(async (req, res) => {
    const body = parseBody(createTenantSchema, req.body);
    const result = await createTenant(req.auth!.user.id, body);
    await pool.query('UPDATE users SET onboarding_draft = NULL WHERE id = $1', [req.auth!.user.id]);
    res.status(201).json(result);
  }),
);

tenantRoutes.get(
  '/current',
  resolveTenant,
  handler(async (req, res) => {
    const { tenant, membership } = auth(req);
    res.json({ tenant: tenantDto(tenant), role: membership.role, branchId: membership.branchId });
  }),
);

tenantRoutes.patch(
  '/current',
  resolveTenant,
  requirePermission('settings:write'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        name: z.string().trim().min(2).max(120).optional(),
        legalName: z.string().trim().max(160).nullable().optional(),
        industryKey: z.string().min(1).optional(),
        locale: z.string().min(2).max(3).optional(),
        timezone: z.string().min(1).max(60).optional(),
        taxRateBp: z.number().int().min(0).max(10000).optional(),
        invoicePrefix: z.string().trim().max(8).optional(),
        currencies: z.array(z.string()).optional(),
        baseCurrency: z.string().optional(),
        paymentMethods: z.array(z.string()).min(1).optional(),
        deliveryEnabled: z.boolean().optional(),
        branding: z.record(z.string(), z.unknown()).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    const updated = await updateTenant(tenant.id, req.auth!.user.id, body as never);
    res.json({ tenant: tenantDto(updated) });
  }),
);

tenantRoutes.get(
  '/current/branches',
  resolveTenant,
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listBranches(tenant.id) });
  }),
);

tenantRoutes.get(
  '/current/members',
  resolveTenant,
  requirePermission('staff:manage'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await listMembers(tenant.id) });
  }),
);

tenantRoutes.post(
  '/current/members',
  resolveTenant,
  requirePermission('staff:manage'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        email: z.string().trim().min(3).max(200),
        fullName: z.string().trim().max(120).optional(),
        role: z.string().min(1),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    const member = await inviteMember(tenant.id, req.auth!.user.id, body);
    res.status(201).json({ member });
  }),
);

tenantRoutes.patch(
  '/current/members/:id',
  resolveTenant,
  requirePermission('staff:manage'),
  handler(async (req, res) => {
    const body = parseBody(z.object({ role: z.string().min(1) }), req.body);
    const { tenant } = auth(req);
    const member = await updateMemberRole(tenant.id, String(req.params.id), req.auth!.user.id, body.role);
    res.json({ member });
  }),
);

tenantRoutes.get(
  '/current/rates',
  resolveTenant,
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await exchangeRates(tenant.id) });
  }),
);

tenantRoutes.post(
  '/current/rates',
  resolveTenant,
  requirePermission('settings:write'),
  handler(async (req, res) => {
    const body = parseBody(
      z.object({
        baseCurrency: z.string().min(3).max(3),
        quoteCurrency: z.string().min(3).max(3),
        rate: z.string().min(1),
      }),
      req.body,
    );
    const { tenant } = auth(req);
    const rate = await addExchangeRate(tenant.id, req.auth!.user.id, body);
    res.status(201).json({ rate });
  }),
);

tenantRoutes.get(
  '/current/audit',
  resolveTenant,
  requirePermission('accounting:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json({ items: await auditTrail(tenant.id) });
  }),
);
