import { Router } from 'express';
import { handler } from '../lib/http';
import { requireAuth, requirePermission, resolveTenant, auth } from '../middleware/auth';
import { dashboard, profitReport, salesReport, type ReportGroup } from '../services/reports';
import { trialBalance } from '../services/ledger';

export const reportRoutes = Router();
reportRoutes.use(requireAuth, resolveTenant);

const GROUPS: ReportGroup[] = ['day', 'product', 'method', 'branch'];

reportRoutes.get(
  '/dashboard',
  requirePermission('dashboard:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(
      await dashboard(tenant.id, {
        days: Number(req.query.days ?? 14),
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      }),
    );
  }),
);

reportRoutes.get(
  '/reports/sales',
  requirePermission('reports:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const groupBy = (typeof req.query.groupBy === 'string' && GROUPS.includes(req.query.groupBy as ReportGroup)
      ? req.query.groupBy
      : 'day') as ReportGroup;
    res.json(
      await salesReport(tenant.id, {
        groupBy,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      }),
    );
  }),
);

reportRoutes.get(
  '/reports/profit',
  requirePermission('reports:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    res.json(
      await profitReport(tenant.id, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      }),
    );
  }),
);

reportRoutes.get(
  '/reports/trial-balance',
  requirePermission('accounting:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const items = await trialBalance(
      tenant.id,
      typeof req.query.from === 'string' ? req.query.from : undefined,
      typeof req.query.to === 'string' ? req.query.to : undefined,
    );
    const debit = items.reduce((sum, row) => sum + BigInt(row.debitMinor), 0n);
    const credit = items.reduce((sum, row) => sum + BigInt(row.creditMinor), 0n);
    res.json({ items, balanced: debit === credit, totalDebitMinor: debit.toString(), totalCreditMinor: credit.toString() });
  }),
);

function csvEscape(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

reportRoutes.get(
  '/reports/export',
  requirePermission('reports:read'),
  handler(async (req, res) => {
    const { tenant } = auth(req);
    const groupBy = (typeof req.query.groupBy === 'string' && GROUPS.includes(req.query.groupBy as ReportGroup)
      ? req.query.groupBy
      : 'day') as ReportGroup;
    const report = await salesReport(tenant.id, {
      groupBy,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
    });
    const headers = Object.keys(report.rows[0] ?? { label: '' });
    const lines = [
      headers.join(','),
      ...report.rows.map((row) => headers.map((key) => csvEscape(row[key])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sales-${groupBy}-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    // BOM keeps Excel happy with Persian/Arabic/Kurdish text.
    res.send(`\uFEFF${lines.join('\n')}`);
  }),
);
