import type { PoolClient } from 'pg';
import { query } from '../db/pool';
import { HttpError } from '../lib/http';

export interface JournalLineInput {
  accountCode: string;
  debit?: bigint;
  credit?: bigint;
  memo?: string;
}

export interface PostEntryInput {
  tenantId: string;
  entryDate?: string;
  memo: string;
  sourceType: string;
  sourceId?: string | null;
  actorUserId?: string | null;
  currency: string;
  lines: JournalLineInput[];
}

/**
 * Posts a balanced double-entry journal entry. Unbalanced input is rejected
 * before anything is written — the ledger can never hold a half-posting.
 */
export async function postJournalEntry(db: PoolClient, input: PostEntryInput): Promise<string | null> {
  const lines = input.lines.filter((line) => (line.debit ?? 0n) !== 0n || (line.credit ?? 0n) !== 0n);
  if (lines.length === 0) return null;

  const totalDebit = lines.reduce((sum, line) => sum + (line.debit ?? 0n), 0n);
  const totalCredit = lines.reduce((sum, line) => sum + (line.credit ?? 0n), 0n);
  if (totalDebit !== totalCredit) {
    throw new HttpError(500, 'JOURNAL_UNBALANCED', 'Journal entry is not balanced', {
      totalDebit: totalDebit.toString(),
      totalCredit: totalCredit.toString(),
    });
  }

  const codes = Array.from(new Set(lines.map((line) => line.accountCode)));
  const accounts = await db.query<{ id: string; code: string }>(
    'SELECT id, code FROM accounts WHERE tenant_id = $1 AND code = ANY($2::text[])',
    [input.tenantId, codes],
  );
  const byCode = new Map(accounts.rows.map((row) => [row.code, row.id]));
  for (const code of codes) {
    if (!byCode.has(code)) {
      throw new HttpError(500, 'ACCOUNT_MISSING', `Chart of accounts is missing ${code}`);
    }
  }

  const entry = await db.query<{ id: string }>(
    `INSERT INTO journal_entries (tenant_id, entry_date, memo, source_type, source_id, actor_user_id)
     VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, $4, $5, $6)
     RETURNING id`,
    [
      input.tenantId,
      input.entryDate ?? null,
      input.memo,
      input.sourceType,
      input.sourceId ?? null,
      input.actorUserId ?? null,
    ],
  );
  const entryId = entry.rows[0].id;

  for (const line of lines) {
    await db.query(
      `INSERT INTO journal_lines (tenant_id, entry_id, account_id, debit_minor, credit_minor, currency, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        input.tenantId,
        entryId,
        byCode.get(line.accountCode),
        (line.debit ?? 0n).toString(),
        (line.credit ?? 0n).toString(),
        input.currency,
        line.memo ?? null,
      ],
    );
  }

  return entryId;
}

export async function trialBalance(tenantId: string, from?: string, to?: string) {
  return query<{
    code: string;
    name: string;
    type: string;
    debitMinor: string;
    creditMinor: string;
    balanceMinor: string;
  }>(
    `SELECT a.code, a.name, a.type,
            COALESCE(SUM(jl.debit_minor), 0)::text AS "debitMinor",
            COALESCE(SUM(jl.credit_minor), 0)::text AS "creditMinor",
            (COALESCE(SUM(jl.debit_minor), 0) - COALESCE(SUM(jl.credit_minor), 0))::text AS "balanceMinor"
       FROM accounts a
       LEFT JOIN journal_lines jl
         ON jl.account_id = a.id
        AND jl.tenant_id = a.tenant_id
        AND ($2::date IS NULL OR jl.entry_id IN (
              SELECT id FROM journal_entries WHERE tenant_id = a.tenant_id AND entry_date >= $2::date))
        AND ($3::date IS NULL OR jl.entry_id IN (
              SELECT id FROM journal_entries WHERE tenant_id = a.tenant_id AND entry_date <= $3::date))
      WHERE a.tenant_id = $1
      GROUP BY a.id
      ORDER BY a.code`,
    [tenantId, from ?? null, to ?? null],
  );
}

export async function journalForSource(tenantId: string, sourceType: string, sourceId: string) {
  return query<{ account_id: string; debit_minor: string; credit_minor: string; currency: string }>(
    `SELECT jl.account_id, jl.debit_minor::text, jl.credit_minor::text, jl.currency
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
      WHERE je.tenant_id = $1 AND je.source_type = $2 AND je.source_id = $3
      ORDER BY jl.id`,
    [tenantId, sourceType, sourceId],
  );
}
