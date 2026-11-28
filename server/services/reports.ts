import { query, queryOne } from '../db/pool';
import { expenseSummary, expensesTotalBase } from './expenses';
import { lowStock } from './inventory';

export interface DashboardOptions {
  branchId?: string;
  days?: number;
}

const COGS_SQL = `
  COALESCE(SUM(ROUND(sl.qty_milli::numeric * sl.unit_cost_minor::numeric / 1000)), 0)::text`;

export async function dashboard(tenantId: string, options: DashboardOptions = {}) {
  const days = Math.min(Math.max(options.days ?? 14, 1), 180);
  const branchId = options.branchId ?? null;

  const today = await queryOne<{ revenue: string; count: string; cogs: string }>(
    `SELECT COALESCE(SUM(s.total_base_minor), 0)::text AS revenue,
            COUNT(*)::text AS count,
            (SELECT ${COGS_SQL}
               FROM sale_lines sl JOIN sales s2 ON s2.id = sl.sale_id
              WHERE s2.tenant_id = $1 AND s2.status = 'completed'
                AND s2.created_at >= date_trunc('day', now())
                AND ($2::uuid IS NULL OR s2.branch_id = $2::uuid)) AS cogs
       FROM sales s
      WHERE s.tenant_id = $1 AND s.status = 'completed'
        AND s.created_at >= date_trunc('day', now())
        AND ($2::uuid IS NULL OR s.branch_id = $2::uuid)`,
    [tenantId, branchId],
  );

  const trend = await query<{ day: string; revenue: string; count: string }>(
    `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
            COALESCE(SUM(total_base_minor), 0)::text AS revenue,
            COUNT(*)::text AS count
       FROM sales
      WHERE tenant_id = $1 AND status = 'completed'
        AND created_at >= date_trunc('day', now()) - ($2 || ' days')::interval
        AND ($3::uuid IS NULL OR branch_id = $3::uuid)
      GROUP BY 1
      ORDER BY 1`,
    [tenantId, String(days - 1), branchId],
  );

  const paymentMix = await query<{ method: string; amount: string; count: string }>(
    `SELECT sp.method, COALESCE(SUM(sp.amount_base_minor), 0)::text AS amount, COUNT(DISTINCT sp.sale_id)::text AS count
       FROM sale_payments sp
       JOIN sales s ON s.id = sp.sale_id
      WHERE s.tenant_id = $1 AND s.status = 'completed'
        AND s.created_at >= date_trunc('day', now()) - ($2 || ' days')::interval
        AND ($3::uuid IS NULL OR s.branch_id = $3::uuid)
      GROUP BY sp.method
      ORDER BY 2 DESC`,
    [tenantId, String(days - 1), branchId],
  );

  const topProducts = await query<{ name: string; qtyMilli: string; revenue: string }>(
    `SELECT sl.name, SUM(sl.qty_milli)::text AS "qtyMilli",
            COALESCE(SUM(sl.line_total_base_minor), 0)::text AS revenue
       FROM sale_lines sl
       JOIN sales s ON s.id = sl.sale_id
      WHERE s.tenant_id = $1 AND s.status = 'completed'
        AND s.created_at >= date_trunc('day', now()) - ($2 || ' days')::interval
        AND ($3::uuid IS NULL OR s.branch_id = $3::uuid)
      GROUP BY sl.name
      ORDER BY 3 DESC
      LIMIT 5`,
    [tenantId, String(days - 1), branchId],
  );

  const recent = await query<{
    id: string;
    number: string;
    totalMinor: string;
    currency: string;
    createdAt: string;
    status: string;
    customerName: string | null;
  }>(
    `SELECT id, number, total_minor::text AS "totalMinor", currency,
            created_at AS "createdAt", status, customer_name AS "customerName"
       FROM sales
      WHERE tenant_id = $1 AND ($2::uuid IS NULL OR branch_id = $2::uuid)
      ORDER BY created_at DESC
      LIMIT 6`,
    [tenantId, branchId],
  );

  const receivables = await queryOne<{ balance: string }>(
    `SELECT COALESCE(SUM(jl.debit_minor - jl.credit_minor), 0)::text AS balance
       FROM journal_lines jl
       JOIN accounts a ON a.id = jl.account_id
      WHERE jl.tenant_id = $1 AND a.code = '1100'`,
    [tenantId],
  );

  const low = await lowStock(tenantId, branchId ?? undefined);
  const revenue = BigInt(today?.revenue ?? '0');
  const cogs = BigInt(today?.cogs ?? '0');
  const count = Number(today?.count ?? 0);

  const series = fillSeries(trend, days);

  return {
    today: {
      revenueMinor: revenue.toString(),
      salesCount: count,
      grossProfitMinor: (revenue - cogs).toString(),
      avgBasketMinor: count > 0 ? (revenue / BigInt(count)).toString() : '0',
    },
    receivablesMinor: (receivables?.balance ?? '0').toString(),
    series,
    paymentMix,
    topProducts,
    lowStock: low,
    recentSales: recent,
  };
}

function fillSeries(
  rows: Array<{ day: string; revenue: string; count: string }>,
  days: number,
): Array<{ day: string; revenue: string; count: number }> {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const out: Array<{ day: string; revenue: string; count: number }> = [];
  const today = new Date();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const key = date.toISOString().slice(0, 10);
    const row = byDay.get(key);
    out.push({ day: key, revenue: row?.revenue ?? '0', count: Number(row?.count ?? 0) });
  }
  return out;
}

export type ReportGroup = 'day' | 'product' | 'method' | 'branch';

export interface ReportOptions {
  from?: string;
  to?: string;
  branchId?: string;
  groupBy: ReportGroup;
}

export async function salesReport(tenantId: string, options: ReportOptions) {
  const branchId = options.branchId ?? null;
  const from = options.from ?? null;
  const to = options.to ?? null;

  const summary = await queryOne<{ revenue: string; count: string; tax: string; discount: string; cogs: string }>(
    `SELECT COALESCE(SUM(s.total_base_minor), 0)::text AS revenue,
            COUNT(*)::text AS count,
            COALESCE(SUM(s.tax_minor), 0)::text AS tax,
            COALESCE(SUM(s.discount_minor), 0)::text AS discount,
            (SELECT ${COGS_SQL}
               FROM sale_lines sl JOIN sales s2 ON s2.id = sl.sale_id
              WHERE s2.tenant_id = $1 AND s2.status = 'completed'
                AND ($2::date IS NULL OR s2.created_at >= $2::date)
                AND ($3::date IS NULL OR s2.created_at < ($3::date + interval '1 day'))
                AND ($4::uuid IS NULL OR s2.branch_id = $4::uuid)) AS cogs
       FROM sales s
      WHERE s.tenant_id = $1 AND s.status = 'completed'
        AND ($2::date IS NULL OR s.created_at >= $2::date)
        AND ($3::date IS NULL OR s.created_at < ($3::date + interval '1 day'))
        AND ($4::uuid IS NULL OR s.branch_id = $4::uuid)`,
    [tenantId, from, to, branchId],
  );

  const dateFilter = `s.created_at >= COALESCE($2::date, '-infinity'::date)
                      AND s.created_at < COALESCE($3::date + interval '1 day', 'infinity'::timestamp)
                      AND ($4::uuid IS NULL OR s.branch_id = $4::uuid)`;

  let rows: Array<Record<string, string>> = [];
  if (options.groupBy === 'day') {
    rows = await query(
      `SELECT to_char(date_trunc('day', s.created_at), 'YYYY-MM-DD') AS label,
              COUNT(*)::text AS "count",
              COALESCE(SUM(s.total_base_minor), 0)::text AS revenue
         FROM sales s
        WHERE s.tenant_id = $1 AND s.status = 'completed' AND ${dateFilter}
        GROUP BY 1 ORDER BY 1`,
      [tenantId, from, to, branchId],
    );
  } else if (options.groupBy === 'product') {
    rows = await query(
      `SELECT sl.name AS label,
              SUM(sl.qty_milli)::text AS "qtyMilli",
              COALESCE(SUM(sl.line_total_base_minor), 0)::text AS revenue,
              COALESCE(SUM(ROUND(sl.qty_milli::numeric * sl.unit_cost_minor::numeric / 1000)), 0)::text AS cost
         FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id
        WHERE s.tenant_id = $1 AND s.status = 'completed' AND ${dateFilter}
        GROUP BY sl.name ORDER BY revenue DESC LIMIT 100`,
      [tenantId, from, to, branchId],
    );
  } else if (options.groupBy === 'method') {
    rows = await query(
      `SELECT sp.method AS label,
              COUNT(DISTINCT sp.sale_id)::text AS "count",
              COALESCE(SUM(sp.amount_base_minor), 0)::text AS revenue
         FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id
        WHERE s.tenant_id = $1 AND s.status = 'completed' AND ${dateFilter}
        GROUP BY sp.method ORDER BY revenue DESC`,
      [tenantId, from, to, branchId],
    );
  } else {
    rows = await query(
      `SELECT b.name AS label,
              COUNT(*)::text AS "count",
              COALESCE(SUM(s.total_base_minor), 0)::text AS revenue
         FROM sales s JOIN branches b ON b.id = s.branch_id
        WHERE s.tenant_id = $1 AND s.status = 'completed' AND ${dateFilter}
        GROUP BY b.name ORDER BY revenue DESC`,
      [tenantId, from, to, branchId],
    );
  }

  return {
    summary: {
      revenueMinor: summary?.revenue ?? '0',
      salesCount: Number(summary?.count ?? 0),
      taxMinor: summary?.tax ?? '0',
      discountMinor: summary?.discount ?? '0',
      grossProfitMinor: (BigInt(summary?.revenue ?? '0') - BigInt(summary?.cogs ?? '0')).toString(),
      cogsMinor: summary?.cogs ?? '0',
    },
    groupBy: options.groupBy,
    rows,
  };
}

export async function auditTrail(tenantId: string, limit = 50) {
  return query<{
    id: string;
    action: string;
    entityType: string;
    entityId: string | null;
    createdAt: string;
    actorName: string | null;
    metadata: Record<string, unknown>;
  }>(
    `SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId",
            a.created_at AS "createdAt", u.full_name AS "actorName", a.metadata
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE a.tenant_id = $1
      ORDER BY a.created_at DESC
      LIMIT $2`,
    [tenantId, Math.min(limit, 200)],
  );
}

export interface ProfitOptions {
  from?: string;
  to?: string;
  branchId?: string;
}

/**
 * Profit is read from the ledger, not recomputed from today's prices: revenue
 * and COGS are the posted 4000/5000 balances for the period, so historical
 * figures never move when a product price changes later.
 */
export async function profitReport(tenantId: string, options: ProfitOptions = {}) {
  const balances = await query<{ code: string; debit: string; credit: string }>(
    `SELECT a.code,
            COALESCE(SUM(jl.debit_minor), 0)::text AS debit,
            COALESCE(SUM(jl.credit_minor), 0)::text AS credit
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       JOIN accounts a ON a.id = jl.account_id
      WHERE jl.tenant_id = $1
        AND a.code IN ('4000', '5000', '5100', '2200')
        AND ($2::date IS NULL OR je.entry_date >= $2::date)
        AND ($3::date IS NULL OR je.entry_date <= $3::date)
      GROUP BY a.code`,
    [tenantId, options.from ?? null, options.to ?? null],
  );
  const byCode = new Map(balances.map((row) => [row.code, row]));
  const net = (code: string) => {
    const row = byCode.get(code);
    return BigInt(row?.credit ?? '0') - BigInt(row?.debit ?? '0');
  };
  const expense = (code: string) => {
    const row = byCode.get(code);
    return BigInt(row?.debit ?? '0') - BigInt(row?.credit ?? '0');
  };

  const netSales = net('4000');
  const cogs = expense('5000');
  const operating = expense('5100');
  const tax = net('2200');
  const grossProfit = netSales - cogs;

  const discounts = await queryOne<{ discounts: string; missingCost: string }>(
    `SELECT COALESCE(SUM(CASE WHEN s.total_minor > 0
                              THEN ROUND(s.discount_minor::numeric * s.total_base_minor::numeric / s.total_minor::numeric)
                              ELSE 0 END), 0)::text AS discounts,
            (SELECT COUNT(*) FROM sale_lines sl
               JOIN sales s2 ON s2.id = sl.sale_id
              WHERE s2.tenant_id = $1 AND s2.status = 'completed'
                AND sl.unit_cost_minor = 0
                AND ($2::date IS NULL OR s2.created_at >= $2::date)
                AND ($3::date IS NULL OR s2.created_at < ($3::date + interval '1 day'))
                AND ($4::uuid IS NULL OR s2.branch_id = $4::uuid))::text AS "missingCost"
       FROM sales s
      WHERE s.tenant_id = $1 AND s.status = 'completed'
        AND ($2::date IS NULL OR s.created_at >= $2::date)
        AND ($3::date IS NULL OR s.created_at < ($3::date + interval '1 day'))
        AND ($4::uuid IS NULL OR s.branch_id = $4::uuid)`,
    [tenantId, options.from ?? null, options.to ?? null, options.branchId ?? null],
  );

  const categories = await expenseSummary(tenantId, {
    from: options.from,
    to: options.to,
    branchId: options.branchId,
  });
  const expensesTotal = await expensesTotalBase(tenantId, {
    from: options.from,
    to: options.to,
    branchId: options.branchId,
  });

  return {
    summary: {
      netSalesMinor: netSales.toString(),
      discountsBaseMinor: discounts?.discounts ?? '0',
      cogsMinor: cogs.toString(),
      grossProfitMinor: grossProfit.toString(),
      operatingExpensesMinor: operating.toString(),
      netProfitMinor: (grossProfit - operating).toString(),
      taxMinor: tax.toString(),
      marginBp: netSales > 0n ? Number((grossProfit * 10000n) / netSales) : 0,
    },
    expenses: {
      totalMinor: expensesTotal.toString(),
      categories,
    },
    dataQuality: {
      linesWithoutCost: Number(discounts?.missingCost ?? 0),
      costDataComplete: Number(discounts?.missingCost ?? 0) === 0,
    },
  };
}
