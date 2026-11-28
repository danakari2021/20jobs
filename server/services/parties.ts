import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '../../shared/currency';
import { convertMinor, parseDecimalToMinor } from '../../shared/money';
import { PAYMENT_ACCOUNT_CODE, type PaymentMethodKey } from '../../shared/permissions';
import { pool, query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { postCashToSession } from './cash';
import { postJournalEntry } from './ledger';
import { latestRate, type TenantRow } from './tenants';

export type PartyType = 'customer' | 'supplier';

const TABLES: Record<PartyType, string> = { customer: 'customers', supplier: 'suppliers' };
const RECEIVABLE_ACCOUNT = '1100';
const PAYABLE_ACCOUNT = '2000';

function table(type: PartyType): string {
  return TABLES[type];
}

export interface PartyInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  creditLimit?: string;
  notes?: string | null;
}

export async function listParties(tenantId: string, type: PartyType, search?: string) {
  const searchTerm = search?.trim() ? `%${search.trim()}%` : null;
  return query<{
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    creditLimitMinor: string;
    isActive: boolean;
    createdAt: string;
    balanceMinor: string;
  }>(
    `SELECT p.id, p.name, p.phone, p.email, p.address,
            ${type === 'customer' ? 'p.credit_limit_minor' : '0::bigint'}::text AS "creditLimitMinor",
            p.is_active AS "isActive", p.created_at AS "createdAt",
            COALESCE((SELECT SUM(pl.amount_minor) FROM party_ledger pl
                       WHERE pl.tenant_id = p.tenant_id AND pl.party_type = $2 AND pl.party_id = p.id), 0)::text
              AS "balanceMinor"
       FROM ${table(type)} p
      WHERE p.tenant_id = $1
        AND ($3::text IS NULL OR p.name ILIKE $3 OR p.phone ILIKE $3)
      ORDER BY p.is_active DESC, p.name
      LIMIT 300`,
    [tenantId, type, searchTerm],
  );
}

export async function createParty(
  tenantId: string,
  tenant: TenantRow,
  actorUserId: string,
  type: PartyType,
  input: PartyInput,
) {
  const name = input.name?.trim();
  if (!name) throw badRequest('NAME_REQUIRED', 'A name is required');
  let creditLimitMinor = 0n;
  if (type === 'customer' && input.creditLimit?.trim()) {
    try {
      creditLimitMinor = parseDecimalToMinor(input.creditLimit, CURRENCIES[tenant.base_currency].minorUnits);
    } catch {
      throw badRequest('INVALID_AMOUNT', 'Credit limit is not a valid amount');
    }
    if (creditLimitMinor < 0n) throw badRequest('INVALID_AMOUNT');
  }

  const row = await queryOne<{ id: string }>(
    type === 'customer'
      ? `INSERT INTO customers (tenant_id, name, phone, email, address, credit_limit_minor, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`
      : `INSERT INTO suppliers (tenant_id, name, phone, email, address, notes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    type === 'customer'
      ? [tenantId, name, input.phone ?? null, input.email ?? null, input.address ?? null, creditLimitMinor.toString(), input.notes ?? null]
      : [tenantId, name, input.phone ?? null, input.email ?? null, input.address ?? null, input.notes ?? null],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: `${type}.created`,
    entityType: type,
    entityId: row?.id ?? null,
    metadata: { name },
  });
  return { id: row?.id ?? null };
}

export async function updateParty(
  tenantId: string,
  actorUserId: string,
  type: PartyType,
  partyId: string,
  input: Partial<PartyInput> & { isActive?: boolean },
) {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM ${table(type)} WHERE id = $1 AND tenant_id = $2`,
    [partyId, tenantId],
  );
  if (!existing) throw notFound('PARTY_NOT_FOUND');

  await query(
    `UPDATE ${table(type)} SET
       name = COALESCE($3, name),
       phone = COALESCE($4, phone),
       email = COALESCE($5, email),
       address = COALESCE($6, address),
       notes = COALESCE($7, notes),
       is_active = COALESCE($8, is_active),
       updated_at = now()
     WHERE id = $1 AND tenant_id = $2`,
    [
      partyId,
      tenantId,
      input.name?.trim() || null,
      input.phone ?? null,
      input.email ?? null,
      input.address ?? null,
      input.notes ?? null,
      input.isActive ?? null,
    ],
  );
  await recordAudit(pool, {
    tenantId,
    actorUserId,
    action: `${type}.updated`,
    entityType: type,
    entityId: partyId,
  });
  return { ok: true };
}

export async function partyBalance(tenantId: string, type: PartyType, partyId: string): Promise<bigint> {
  const row = await queryOne<{ balance: string }>(
    `SELECT COALESCE(SUM(amount_minor), 0)::text AS balance
       FROM party_ledger
      WHERE tenant_id = $1 AND party_type = $2 AND party_id = $3`,
    [tenantId, type, partyId],
  );
  return BigInt(row?.balance ?? '0');
}

export async function partyLedger(tenantId: string, type: PartyType, partyId: string) {
  const party = await queryOne<{ id: string; name: string; phone: string | null }>(
    `SELECT id, name, phone FROM ${table(type)} WHERE id = $1 AND tenant_id = $2`,
    [partyId, tenantId],
  );
  if (!party) throw notFound('PARTY_NOT_FOUND');
  const entries = await query<{
    id: string;
    entryType: string;
    amountMinor: string;
    currency: string;
    dueDate: string | null;
    memo: string | null;
    createdAt: string;
  }>(
    `SELECT id, entry_type AS "entryType", amount_minor::text AS "amountMinor", currency,
            due_date AS "dueDate", memo, created_at AS "createdAt"
       FROM party_ledger
      WHERE tenant_id = $1 AND party_type = $2 AND party_id = $3
      ORDER BY created_at`,
    [tenantId, type, partyId],
  );
  return {
    party: { ...party, type, balanceMinor: (await partyBalance(tenantId, type, partyId)).toString() },
    entries,
  };
}

export interface AgingRow {
  id: string;
  name: string;
  phone: string | null;
  creditLimitMinor: string;
  balanceMinor: string;
  currentMinor: string;
  days1to30Minor: string;
  days31to60Minor: string;
  over60Minor: string;
  overdueMinor: string;
  openInvoices: number;
}

/**
 * Ages open invoices FIFO: payments settle the oldest due invoice first, which
 * is how a shopkeeper reads a customer's account.
 */
export async function aging(tenantId: string, type: PartyType): Promise<AgingRow[]> {
  const rows = await query<{
    id: string;
    name: string;
    phone: string | null;
    creditLimitMinor: string;
    entryType: string;
    amountMinor: string;
    dueDate: string | Date | null;
    createdAt: string;
  }>(
    `SELECT p.id, p.name, p.phone,
            ${type === 'customer' ? 'p.credit_limit_minor' : '0::bigint'}::text AS "creditLimitMinor",
            e.entry_type AS "entryType", e.amount_minor::text AS "amountMinor",
            e.due_date AS "dueDate", e.created_at AS "createdAt"
       FROM ${table(type)} p
       LEFT JOIN party_ledger e
         ON e.party_id = p.id AND e.tenant_id = p.tenant_id AND e.party_type = $2
      WHERE p.tenant_id = $1 AND p.is_active = true
      ORDER BY p.name, e.due_date NULLS LAST, e.created_at`,
    [tenantId, type],
  );

  const today = new Date();
  const byParty = new Map<
    string,
    AgingRow & { invoices: Array<{ amount: bigint; dueDate: string | Date | null }>; payments: bigint }
  >();

  for (const row of rows) {
    let entry = byParty.get(row.id);
    if (!entry) {
      entry = {
        id: row.id,
        name: row.name,
        phone: row.phone,
        creditLimitMinor: row.creditLimitMinor,
        balanceMinor: '0',
        currentMinor: '0',
        days1to30Minor: '0',
        days31to60Minor: '0',
        over60Minor: '0',
        overdueMinor: '0',
        openInvoices: 0,
        invoices: [],
        payments: 0n,
      };
      byParty.set(row.id, entry);
    }
    if (!row.entryType) continue;
    const amount = BigInt(row.amountMinor);
    if (amount >= 0n) {
      entry.invoices.push({ amount, dueDate: row.dueDate });
    } else {
      entry.payments += -amount;
    }
  }

  const out: AgingRow[] = [];
  for (const entry of byParty.values()) {
    const balance = entry.invoices.reduce((sum, inv) => sum + inv.amount, 0n) - entry.payments;
    let paymentsLeft = entry.payments;
    let current = 0n;
    let b1 = 0n;
    let b2 = 0n;
    let b3 = 0n;
    let overdue = 0n;
    let open = 0;

    for (const invoice of entry.invoices) {
      let remaining = invoice.amount;
      if (paymentsLeft > 0n) {
        const applied = paymentsLeft >= remaining ? remaining : paymentsLeft;
        remaining -= applied;
        paymentsLeft -= applied;
      }
      if (remaining <= 0n) continue;
      open += 1;
      // pg returns DATE columns as Date objects, so normalise before diffing.
      const due = invoice.dueDate ? new Date(invoice.dueDate) : null;
      const days = due && !Number.isNaN(due.getTime())
        ? Math.floor((today.getTime() - due.getTime()) / 86_400_000)
        : 0;
      if (days <= 0) current += remaining;
      else if (days <= 30) {
        b1 += remaining;
        overdue += remaining;
      } else if (days <= 60) {
        b2 += remaining;
        overdue += remaining;
      } else {
        b3 += remaining;
        overdue += remaining;
      }
    }

    out.push({
      id: entry.id,
      name: entry.name,
      phone: entry.phone,
      creditLimitMinor: entry.creditLimitMinor,
      balanceMinor: balance.toString(),
      currentMinor: current.toString(),
      days1to30Minor: b1.toString(),
      days31to60Minor: b2.toString(),
      over60Minor: b3.toString(),
      overdueMinor: overdue.toString(),
      openInvoices: open,
    });
  }

  return out.sort((a, b) => {
    const diff = BigInt(b.balanceMinor) - BigInt(a.balanceMinor);
    return diff > 0n ? 1 : diff < 0n ? -1 : a.name.localeCompare(b.name);
  });
}

export interface PartyPaymentInput {
  partyType: PartyType;
  partyId: string;
  amount: string;
  currency?: string;
  method?: PaymentMethodKey;
  branchId?: string;
  note?: string;
}

export async function recordPartyPayment(params: {
  tenantId: string;
  tenant: TenantRow;
  actorUserId: string;
  input: PartyPaymentInput;
}) {
  const { tenantId, tenant, actorUserId, input } = params;
  const type = input.partyType;
  if (type !== 'customer' && type !== 'supplier') throw badRequest('INVALID_PARTY_TYPE');

  const currency = (input.currency ?? tenant.base_currency) as CurrencyCode;
  if (!isCurrencyCode(currency)) throw badRequest('INVALID_CURRENCY');
  if (!tenant.currencies.includes(currency)) throw badRequest('CURRENCY_NOT_ENABLED');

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
    const party = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM ${table(type)} WHERE id = $1 AND tenant_id = $2`,
      [input.partyId, tenantId],
    );
    if (party.rows.length === 0) throw notFound('PARTY_NOT_FOUND');

    const balanceRow = await db.query<{ balance: string }>(
      `SELECT COALESCE(SUM(amount_minor), 0)::text AS balance
         FROM party_ledger WHERE tenant_id = $1 AND party_type = $2 AND party_id = $3`,
      [tenantId, type, input.partyId],
    );
    const balance = BigInt(balanceRow.rows[0].balance);
    if (balance <= 0n) throw conflict('NOTHING_DUE', 'This account has no outstanding balance');
    if (amountBaseMinor > balance) {
      throw conflict('OVERPAYMENT', 'Payment is larger than the outstanding balance');
    }

    const branch = await db.query<{ id: string }>(
      `SELECT id FROM branches
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
        ORDER BY is_default DESC, created_at ASC LIMIT 1`,
      [tenantId, input.branchId ?? null],
    );
    if (branch.rows.length === 0) throw notFound('BRANCH_NOT_FOUND');
    const branchId = branch.rows[0].id;

    const paymentAccount = PAYMENT_ACCOUNT_CODE[method] ?? '1000';
    await postJournalEntry(db, {
      tenantId,
      memo: `${type === 'customer' ? 'Customer receipt' : 'Supplier payment'} — ${party.rows[0].name}`.slice(0, 200),
      sourceType: `${type}_payment`,
      sourceId: input.partyId,
      actorUserId,
      currency: tenant.base_currency,
      lines:
        type === 'customer'
          ? [
              { accountCode: paymentAccount, debit: amountBaseMinor, memo: method },
              { accountCode: RECEIVABLE_ACCOUNT, credit: amountBaseMinor, memo: 'Settlement' },
            ]
          : [
              { accountCode: PAYABLE_ACCOUNT, debit: amountBaseMinor, memo: 'Settlement' },
              { accountCode: paymentAccount, credit: amountBaseMinor, memo: method },
            ],
    });

    await db.query(
      `INSERT INTO party_ledger
         (tenant_id, party_type, party_id, entry_type, amount_minor, currency, memo, ref_type, actor_user_id)
       VALUES ($1,$2,$3,'payment',$4,$5,$6,'payment',$7)`,
      [tenantId, type, input.partyId, (-amountBaseMinor).toString(), tenant.base_currency, input.note ?? null, actorUserId],
    );

    if (method === 'cash') {
      await postCashToSession(db, {
        tenantId,
        branchId,
        kind: type === 'customer' ? 'customer_payment' : 'supplier_payment',
        amountMinor: type === 'customer' ? amountMinor : -amountMinor,
        currency,
        amountBaseMinor: type === 'customer' ? amountBaseMinor : -amountBaseMinor,
        method,
        refType: `${type}_payment`,
        refId: input.partyId,
        note: input.note ?? null,
        actorUserId,
      });
    }

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: `${type}.payment_recorded`,
      entityType: type,
      entityId: input.partyId,
      metadata: { amountMinor: amountMinor.toString(), currency, baseMinor: amountBaseMinor.toString(), method },
    });

    return {
      balanceMinor: (balance - amountBaseMinor).toString(),
      amountBaseMinor: amountBaseMinor.toString(),
    };
  });
}
