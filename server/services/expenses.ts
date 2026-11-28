import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '../../shared/currency';
import { convertMinor, parseDecimalToMinor } from '../../shared/money';
import { PAYMENT_ACCOUNT_CODE, type PaymentMethodKey } from '../../shared/permissions';
import { query, queryOne, withTransaction } from '../db/pool';
import { badRequest, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { postCashToSession } from './cash';
import { postJournalEntry } from './ledger';
import { latestRate, type TenantRow } from './tenants';

export interface ExpenseInput {
  branchId?: string;
  category: string;
  description: string;
  amount: string;
  currency?: string;
  method?: PaymentMethodKey;
  spentAt?: string;
  note?: string;
}

/** An expense paid on credit is a payable to the supplier, not a receivable. */
function creditAccountFor(method: PaymentMethodKey): string {
  return method === 'credit' || method === 'installment' ? '2000' : PAYMENT_ACCOUNT_CODE[method] ?? '1000';
}

export async function createExpense(params: {
  tenantId: string;
  tenant: TenantRow;
  actorUserId: string;
  input: ExpenseInput;
}) {
  const { tenantId, tenant, actorUserId, input } = params;
  const category = input.category?.trim();
  const description = input.description?.trim();
  if (!category) throw badRequest('CATEGORY_REQUIRED', 'Choose an expense category');
  if (!description) throw badRequest('DESCRIPTION_REQUIRED', 'Describe the expense');

  const currency = (input.currency ?? tenant.base_currency) as CurrencyCode;
  if (!isCurrencyCode(currency)) throw badRequest('INVALID_CURRENCY');
  if (!tenant.currencies.includes(currency)) {
    throw badRequest('CURRENCY_NOT_ENABLED', 'This currency is not enabled for the business');
  }

  let amountMinor = 0n;
  try {
    amountMinor = parseDecimalToMinor(input.amount, CURRENCIES[currency].minorUnits);
  } catch {
    throw badRequest('INVALID_AMOUNT', 'Amount is not valid');
  }
  if (amountMinor <= 0n) throw badRequest('INVALID_AMOUNT', 'Amount must be greater than zero');

  let rate = { num: 1n, scale: 1n };
  if (currency !== tenant.base_currency) {
    const found = await latestRate(tenantId, tenant.base_currency, currency);
    if (!found) throw badRequest('MISSING_EXCHANGE_RATE', 'No exchange rate for this currency');
    rate = { num: found.num, scale: found.scale };
  }
  const amountBaseMinor = convertMinor(amountMinor, currency, tenant.base_currency, rate.scale, rate.num);
  const method = (input.method ?? 'cash') as PaymentMethodKey;
  if (!(method in PAYMENT_ACCOUNT_CODE)) throw badRequest('INVALID_PAYMENT_METHOD');

  return withTransaction(async (db) => {
    const branch = await db.query<{ id: string }>(
      `SELECT id FROM branches
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
        ORDER BY is_default DESC, created_at ASC LIMIT 1`,
      [tenantId, input.branchId ?? null],
    );
    if (branch.rows.length === 0) throw notFound('BRANCH_NOT_FOUND');
    const branchId = branch.rows[0].id;

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO expenses
         (tenant_id, branch_id, category, description, amount_minor, currency, amount_base_minor,
          fx_rate_num, fx_rate_scale, method, spent_at, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11::date, CURRENT_DATE),$12,$13)
       RETURNING id`,
      [
        tenantId,
        branchId,
        category,
        description,
        amountMinor.toString(),
        currency,
        amountBaseMinor.toString(),
        rate.num.toString(),
        rate.scale.toString(),
        method,
        input.spentAt ?? null,
        input.note ?? null,
        actorUserId,
      ],
    );
    const expenseId = inserted.rows[0].id;

    await postJournalEntry(db, {
      tenantId,
      memo: `Expense — ${category}: ${description}`.slice(0, 200),
      sourceType: 'expense',
      sourceId: expenseId,
      actorUserId,
      currency: tenant.base_currency,
      lines: [
        { accountCode: '5100', debit: amountBaseMinor, memo: category },
        { accountCode: creditAccountFor(method), credit: amountBaseMinor, memo: method },
      ],
    });

    let cashSessionId: string | null = null;
    if (method === 'cash') {
      cashSessionId = await postCashToSession(db, {
        tenantId,
        branchId,
        kind: 'expense',
        amountMinor: -amountMinor,
        currency,
        amountBaseMinor: -amountBaseMinor,
        method,
        refType: 'expense',
        refId: expenseId,
        note: description,
        actorUserId,
      });
      if (cashSessionId) {
        await db.query('UPDATE expenses SET cash_session_id = $2 WHERE id = $1', [expenseId, cashSessionId]);
      }
    }

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: 'expense.created',
      entityType: 'expense',
      entityId: expenseId,
      metadata: { category, amountMinor: amountMinor.toString(), currency, baseMinor: amountBaseMinor.toString(), method },
    });

    return { expenseId, amountBaseMinor: amountBaseMinor.toString() };
  });
}

export async function listExpenses(
  tenantId: string,
  options: { from?: string; to?: string; branchId?: string; limit?: number } = {},
) {
  const params: unknown[] = [tenantId];
  const filters = ['e.tenant_id = $1'];
  if (options.from) {
    params.push(options.from);
    filters.push(`e.spent_at >= $${params.length}::date`);
  }
  if (options.to) {
    params.push(options.to);
    filters.push(`e.spent_at <= $${params.length}::date`);
  }
  if (options.branchId) {
    params.push(options.branchId);
    filters.push(`e.branch_id = $${params.length}`);
  }
  params.push(Math.min(Math.max(options.limit ?? 100, 1), 300));

  return query<{
    id: string;
    category: string;
    description: string;
    amountMinor: string;
    amountBaseMinor: string;
    currency: string;
    method: string;
    spentAt: string;
    createdAt: string;
    branchName: string;
    createdByName: string | null;
  }>(
    `SELECT e.id, e.category, e.description, e.amount_minor::text AS "amountMinor",
            e.amount_base_minor::text AS "amountBaseMinor", e.currency, e.method,
            e.spent_at AS "spentAt", e.created_at AS "createdAt",
            b.name AS "branchName", u.full_name AS "createdByName"
       FROM expenses e
       JOIN branches b ON b.id = e.branch_id
       LEFT JOIN users u ON u.id = e.created_by
      WHERE ${filters.join(' AND ')}
      ORDER BY e.spent_at DESC, e.created_at DESC
      LIMIT $${params.length}`,
    params,
  );
}

export async function expenseSummary(
  tenantId: string,
  options: { from?: string; to?: string; branchId?: string } = {},
) {
  return query<{ category: string; totalBaseMinor: string; count: string }>(
    `SELECT e.category,
            COALESCE(SUM(e.amount_base_minor), 0)::text AS "totalBaseMinor",
            COUNT(*)::text AS "count"
       FROM expenses e
      WHERE e.tenant_id = $1
        AND ($2::date IS NULL OR e.spent_at >= $2::date)
        AND ($3::date IS NULL OR e.spent_at <= $3::date)
        AND ($4::uuid IS NULL OR e.branch_id = $4::uuid)
      GROUP BY e.category
      ORDER BY 2 DESC`,
    [tenantId, options.from ?? null, options.to ?? null, options.branchId ?? null],
  );
}

export async function expensesTotalBase(
  tenantId: string,
  options: { from?: string; to?: string; branchId?: string } = {},
): Promise<bigint> {
  const row = await queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(amount_base_minor), 0)::text AS total
       FROM expenses
      WHERE tenant_id = $1
        AND ($2::date IS NULL OR spent_at >= $2::date)
        AND ($3::date IS NULL OR spent_at <= $3::date)
        AND ($4::uuid IS NULL OR branch_id = $4::uuid)`,
    [tenantId, options.from ?? null, options.to ?? null, options.branchId ?? null],
  );
  return BigInt(row?.total ?? '0');
}
