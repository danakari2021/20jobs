import type { PoolClient, QueryResultRow } from 'pg';
import { CURRENCIES } from '../../shared/currency';
import { parseDecimalToMinor } from '../../shared/money';
import { query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { postJournalEntry } from './ledger';
import type { TenantRow } from './tenants';

export const DEFAULT_REGISTER = 'Main register';

export interface CashSessionRow extends QueryResultRow {
  id: string;
  branch_id: string;
  register_name: string;
  status: string;
  opening_cash_minor: string;
  expected_cash_minor: string | null;
  counted_cash_minor: string | null;
  difference_minor: string | null;
  note: string | null;
  opened_at: string;
  closed_at: string | null;
  opened_by_name: string | null;
  closed_by_name: string | null;
  branch_name: string;
}

const SESSION_SELECT = `
  SELECT cs.id, cs.branch_id, cs.register_name, cs.status,
         cs.opening_cash_minor::text AS "opening_cash_minor",
         cs.expected_cash_minor::text AS "expected_cash_minor",
         cs.counted_cash_minor::text AS "counted_cash_minor",
         cs.difference_minor::text AS "difference_minor",
         cs.note, cs.opened_at, cs.closed_at,
         opener.full_name AS "opened_by_name", closer.full_name AS "closed_by_name",
         b.name AS "branch_name"
    FROM cash_sessions cs
    JOIN branches b ON b.id = cs.branch_id
    LEFT JOIN users opener ON opener.id = cs.opened_by
    LEFT JOIN users closer ON closer.id = cs.closed_by`;

export function toSessionDto(row: CashSessionRow) {
  return {
    id: row.id,
    branchId: row.branch_id,
    branchName: row.branch_name,
    registerName: row.register_name,
    status: row.status,
    openingCashMinor: row.opening_cash_minor,
    expectedCashMinor: row.expected_cash_minor,
    countedCashMinor: row.counted_cash_minor,
    differenceMinor: row.difference_minor,
    note: row.note,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    openedByName: row.opened_by_name,
    closedByName: row.closed_by_name,
  };
}

/** Drawer movements for a session, in accounting-currency minor units. */
export async function sessionMovements(sessionId: string) {
  return query<{
    id: string;
    kind: string;
    amountMinor: string;
    amountBaseMinor: string;
    currency: string;
    method: string;
    note: string | null;
    createdAt: string;
    actorName: string | null;
  }>(
    `SELECT cm.id, cm.kind, cm.amount_minor::text AS "amountMinor",
            cm.amount_base_minor::text AS "amountBaseMinor", cm.currency, cm.method,
            cm.note, cm.created_at AS "createdAt", u.full_name AS "actorName"
       FROM cash_movements cm
       LEFT JOIN users u ON u.id = cm.actor_user_id
      WHERE cm.session_id = $1
      ORDER BY cm.created_at`,
    [sessionId],
  );
}

export async function sessionNetMinor(sessionId: string): Promise<bigint> {
  const row = await queryOne<{ net: string }>(
    'SELECT COALESCE(SUM(amount_base_minor), 0)::text AS net FROM cash_movements WHERE session_id = $1',
    [sessionId],
  );
  return BigInt(row?.net ?? '0');
}

/**
 * Records a drawer movement on the register that is open for this branch.
 * Sales, refunds, expenses and party payments all funnel through here so the
 * expected cash figure is always derived, never typed in by hand.
 */
export async function postCashToSession(
  db: PoolClient,
  input: {
    tenantId: string;
    branchId: string;
    kind: 'sale' | 'refund' | 'expense' | 'customer_payment' | 'supplier_payment' | 'cash_in' | 'cash_out';
    amountMinor: bigint;
    currency: string;
    amountBaseMinor: bigint;
    method?: string;
    refType?: string;
    refId?: string | null;
    note?: string | null;
    actorUserId: string | null;
  },
): Promise<string | null> {
  if (input.amountBaseMinor === 0n) return null;
  const session = await db.query<{ id: string }>(
    `SELECT id FROM cash_sessions
      WHERE tenant_id = $1 AND branch_id = $2 AND status = 'open'
      ORDER BY opened_at ASC LIMIT 1`,
    [input.tenantId, input.branchId],
  );
  const sessionId = session.rows[0]?.id;
  if (!sessionId) return null;
  await db.query(
    `INSERT INTO cash_movements
       (tenant_id, session_id, branch_id, kind, amount_minor, currency, amount_base_minor,
        method, ref_type, ref_id, note, actor_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      input.tenantId,
      sessionId,
      input.branchId,
      input.kind,
      input.amountMinor.toString(),
      input.currency,
      input.amountBaseMinor.toString(),
      input.method ?? 'cash',
      input.refType ?? null,
      input.refId ?? null,
      input.note ?? null,
      input.actorUserId,
    ],
  );
  return sessionId;
}

export async function openSession(
  tenantId: string,
  tenant: TenantRow,
  actorUserId: string,
  input: { branchId: string; registerName?: string; openingCash?: string },
) {
  const registerName = (input.registerName?.trim() || DEFAULT_REGISTER).slice(0, 60);
  const dp = CURRENCIES[tenant.base_currency].minorUnits;
  let opening = 0n;
  try {
    opening = parseDecimalToMinor(input.openingCash ?? '0', dp);
  } catch {
    throw badRequest('INVALID_AMOUNT', 'Opening cash is not a valid amount');
  }
  if (opening < 0n) throw badRequest('INVALID_AMOUNT', 'Opening cash cannot be negative');

  return withTransaction(async (db) => {
    const branch = await db.query('SELECT id FROM branches WHERE id = $1 AND tenant_id = $2', [
      input.branchId,
      tenantId,
    ]);
    if ((branch.rowCount ?? 0) === 0) throw notFound('BRANCH_NOT_FOUND');

    const existing = await db.query(
      `SELECT 1 FROM cash_sessions
        WHERE tenant_id = $1 AND branch_id = $2 AND register_name = $3 AND status = 'open'`,
      [tenantId, input.branchId, registerName],
    );
    if ((existing.rowCount ?? 0) > 0) {
      throw conflict('REGISTER_ALREADY_OPEN', 'This register already has an open session');
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO cash_sessions (tenant_id, branch_id, register_name, opening_cash_minor, opened_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [tenantId, input.branchId, registerName, opening.toString(), actorUserId],
    );
    const sessionId = inserted.rows[0].id;
    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: 'cash.session_opened',
      entityType: 'cash_session',
      entityId: sessionId,
      metadata: { registerName, openingMinor: opening.toString() },
    });
    return { sessionId, registerName, openingCashMinor: opening.toString() };
  });
}

export async function currentSession(tenantId: string, branchId?: string) {
  const row = await queryOne<CashSessionRow>(
    `${SESSION_SELECT}
      WHERE cs.tenant_id = $1 AND cs.status = 'open'
        AND ($2::uuid IS NULL OR cs.branch_id = $2::uuid)
      ORDER BY cs.opened_at DESC LIMIT 1`,
    [tenantId, branchId ?? null],
  );
  if (!row) return { session: null, movements: [], totals: null };
  const movements = await sessionMovements(row.id);
  const net = await sessionNetMinor(row.id);
  const expected = BigInt(row.opening_cash_minor) + net;
  return {
    session: toSessionDto(row),
    movements,
    totals: {
      netMinor: net.toString(),
      expectedCashMinor: expected.toString(),
      movementCount: movements.length,
    },
  };
}

export async function closeSession(
  tenantId: string,
  tenant: TenantRow,
  actorUserId: string,
  sessionId: string,
  input: { countedCash: string; note?: string },
) {
  const dp = CURRENCIES[tenant.base_currency].minorUnits;
  let counted = 0n;
  try {
    counted = parseDecimalToMinor(input.countedCash, dp);
  } catch {
    throw badRequest('INVALID_AMOUNT', 'Counted cash is not a valid amount');
  }
  if (counted < 0n) throw badRequest('INVALID_AMOUNT', 'Counted cash cannot be negative');

  return withTransaction(async (db) => {
    const found = await db.query<{ id: string; status: string; register_name: string; opening_cash_minor: string }>(
      'SELECT id, status, register_name, opening_cash_minor::text FROM cash_sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
      [sessionId, tenantId],
    );
    const session = found.rows[0];
    if (!session) throw notFound('CASH_SESSION_NOT_FOUND');
    if (session.status !== 'open') throw conflict('SESSION_CLOSED', 'This register is already closed');

    const netRow = await db.query<{ net: string }>(
      'SELECT COALESCE(SUM(amount_base_minor), 0)::text AS net FROM cash_movements WHERE session_id = $1',
      [sessionId],
    );
    const expected = BigInt(session.opening_cash_minor) + BigInt(netRow.rows[0].net);
    const difference = counted - expected;

    if (difference !== 0n) {
      const magnitude = difference < 0n ? -difference : difference;
      await postJournalEntry(db, {
        tenantId,
        memo: `Cash count difference — ${session.register_name}`,
        sourceType: 'cash_session',
        sourceId: sessionId,
        actorUserId,
        currency: tenant.base_currency,
        lines:
          difference < 0n
            ? [
                { accountCode: '5100', debit: magnitude, memo: 'Cash shortage' },
                { accountCode: '1000', credit: magnitude, memo: 'Cash shortage' },
              ]
            : [
                { accountCode: '1000', debit: magnitude, memo: 'Cash overage' },
                { accountCode: '4000', credit: magnitude, memo: 'Cash overage' },
              ],
      });
    }

    await db.query(
      `UPDATE cash_sessions
          SET status = 'closed', expected_cash_minor = $2, counted_cash_minor = $3,
              difference_minor = $4, closed_by = $5, closed_at = now(), note = COALESCE($6, note)
        WHERE id = $1`,
      [sessionId, expected.toString(), counted.toString(), difference.toString(), actorUserId, input.note ?? null],
    );

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: 'cash.session_closed',
      entityType: 'cash_session',
      entityId: sessionId,
      metadata: { expectedMinor: expected.toString(), countedMinor: counted.toString(), differenceMinor: difference.toString() },
    });

    return {
      expectedCashMinor: expected.toString(),
      countedCashMinor: counted.toString(),
      differenceMinor: difference.toString(),
    };
  });
}

export async function addSessionMovement(
  tenantId: string,
  tenant: TenantRow,
  actorUserId: string,
  sessionId: string,
  input: { kind: 'cash_in' | 'cash_out'; amount: string; note?: string },
) {
  const dp = CURRENCIES[tenant.base_currency].minorUnits;
  let amount = 0n;
  try {
    amount = parseDecimalToMinor(input.amount, dp);
  } catch {
    throw badRequest('INVALID_AMOUNT', 'Amount is not valid');
  }
  if (amount <= 0n) throw badRequest('INVALID_AMOUNT', 'Amount must be greater than zero');

  return withTransaction(async (db) => {
    const found = await db.query<{ id: string; status: string; branch_id: string }>(
      'SELECT id, status, branch_id FROM cash_sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
      [sessionId, tenantId],
    );
    const session = found.rows[0];
    if (!session) throw notFound('CASH_SESSION_NOT_FOUND');
    if (session.status !== 'open') throw conflict('SESSION_CLOSED', 'This register is closed');

    const signed = input.kind === 'cash_out' ? -amount : amount;
    await db.query(
      `INSERT INTO cash_movements
         (tenant_id, session_id, branch_id, kind, amount_minor, currency, amount_base_minor, method, note, actor_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$5,'cash',$7,$8)`,
      [
        tenantId,
        sessionId,
        session.branch_id,
        input.kind,
        signed.toString(),
        tenant.base_currency,
        input.note ?? null,
        actorUserId,
      ],
    );
    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: `cash.${input.kind}`,
      entityType: 'cash_session',
      entityId: sessionId,
      metadata: { amountMinor: signed.toString() },
    });
    return { amountMinor: signed.toString() };
  });
}

export async function listSessions(tenantId: string, limit = 25) {
  const rows = await query<CashSessionRow>(
    `${SESSION_SELECT}
      WHERE cs.tenant_id = $1
      ORDER BY cs.opened_at DESC
      LIMIT $2`,
    [tenantId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows.map(toSessionDto);
}

export async function sessionDetail(tenantId: string, sessionId: string) {
  const row = await queryOne<CashSessionRow>(
    `${SESSION_SELECT} WHERE cs.tenant_id = $1 AND cs.id = $2`,
    [tenantId, sessionId],
  );
  if (!row) throw notFound('CASH_SESSION_NOT_FOUND');
  const movements = await sessionMovements(sessionId);
  const net = await sessionNetMinor(sessionId);
  return {
    session: toSessionDto(row),
    movements,
    totals: {
      netMinor: net.toString(),
      expectedCashMinor: (BigInt(row.opening_cash_minor) + net).toString(),
      movementCount: movements.length,
    },
  };
}
