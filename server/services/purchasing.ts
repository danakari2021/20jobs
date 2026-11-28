import type { PoolClient } from 'pg';
import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '../../shared/currency';
import { convertMinor, mulQty, parseDecimalToMinor, parseQtyMilli } from '../../shared/money';
import { PAYMENT_ACCOUNT_CODE, type PaymentMethodKey } from '../../shared/permissions';
import { query, queryOne, withTransaction } from '../db/pool';
import { badRequest, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { applyStockMovement, defaultWarehouseForBranch } from './inventory';
import { postCashToSession } from './cash';
import { postJournalEntry } from './ledger';
import { latestRate, type TenantRow } from './tenants';

export interface PurchaseLineInput {
  productId: string;
  qty: string;
  unitCost: string;
}

export interface PurchaseInput {
  supplierId: string;
  branchId?: string;
  warehouseId?: string;
  currency?: string;
  paidAmount?: string;
  method?: PaymentMethodKey;
  dueDate?: string;
  note?: string;
  lines: PurchaseLineInput[];
}

async function nextPurchaseNumber(
  db: PoolClient,
  tenantId: string,
  branchId: string,
  branchCode: string,
): Promise<string> {
  const row = await db.query<{ value: number }>(
    `INSERT INTO document_sequences (tenant_id, branch_id, doc_type, next_value)
     VALUES ($1, $2, 'purchase', 2)
     ON CONFLICT (tenant_id, branch_id, doc_type)
       DO UPDATE SET next_value = document_sequences.next_value + 1
     RETURNING next_value - 1 AS value`,
    [tenantId, branchId],
  );
  const value = row.rows[0]?.value ?? 1;
  return `PUR-${branchCode}-${String(value).padStart(6, '0')}`;
}

/**
 * Receives stock from a supplier in one transaction: goods in, cost updated,
 * cash or payable out, and a balanced journal entry.
 */
export async function createPurchaseReceipt(params: {
  tenantId: string;
  tenant: TenantRow;
  actorUserId: string;
  input: PurchaseInput;
}) {
  const { tenantId, tenant, actorUserId, input } = params;
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw badRequest('EMPTY_RECEIPT', 'Add at least one product line');
  }
  if (input.lines.length > 200) throw badRequest('RECEIPT_TOO_LARGE');

  const currency = (input.currency ?? tenant.base_currency) as CurrencyCode;
  if (!isCurrencyCode(currency)) throw badRequest('INVALID_CURRENCY');
  if (!tenant.currencies.includes(currency)) throw badRequest('CURRENCY_NOT_ENABLED');
  const dp = CURRENCIES[currency].minorUnits;

  let rate = { num: 1n, scale: 1n };
  if (currency !== tenant.base_currency) {
    const found = await latestRate(tenantId, tenant.base_currency, currency);
    if (!found) throw badRequest('MISSING_EXCHANGE_RATE', 'No exchange rate for this currency');
    rate = { num: found.num, scale: found.scale };
  }

  const method = (input.method ?? 'cash') as PaymentMethodKey;
  if (!(method in PAYMENT_ACCOUNT_CODE)) throw badRequest('INVALID_PAYMENT_METHOD');

  return withTransaction(async (db) => {
    const supplier = await db.query<{ id: string; name: string }>(
      'SELECT id, name FROM suppliers WHERE id = $1 AND tenant_id = $2 AND is_active = true',
      [input.supplierId, tenantId],
    );
    if (supplier.rows.length === 0) throw notFound('SUPPLIER_NOT_FOUND');

    const branch = await db.query<{ id: string; code: string }>(
      `SELECT id, code FROM branches
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
        ORDER BY is_default DESC, created_at ASC LIMIT 1`,
      [tenantId, input.branchId ?? null],
    );
    if (branch.rows.length === 0) throw notFound('BRANCH_NOT_FOUND');
    const branchRow = branch.rows[0];

    const warehouse = input.warehouseId
      ? (
          await db.query<{ id: string; branch_id: string }>(
            'SELECT id, branch_id FROM warehouses WHERE id = $1 AND tenant_id = $2',
            [input.warehouseId, tenantId],
          )
        ).rows[0]
      : await defaultWarehouseForBranch(tenantId, branchRow.id);
    if (!warehouse) throw notFound('WAREHOUSE_NOT_FOUND');

    const productIds = Array.from(new Set(input.lines.map((line) => line.productId)));
    const products = await db.query<{
      id: string;
      name: string;
      sku: string | null;
      unit: string;
      track_inventory: boolean;
    }>(
      `SELECT id, name, sku, unit, track_inventory FROM products
        WHERE tenant_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
      [tenantId, productIds],
    );
    if (products.rows.length !== productIds.length) throw notFound('PRODUCT_NOT_FOUND');
    const byId = new Map(products.rows.map((row) => [row.id, row]));

    const lines = input.lines.map((line) => {
      const product = byId.get(line.productId);
      if (!product) throw notFound('PRODUCT_NOT_FOUND');
      const qtyMilli = parseQtyMilli(line.qty);
      if (qtyMilli <= 0n) throw badRequest('INVALID_QTY', 'Quantity must be positive');
      let unitCostMinor = 0n;
      try {
        unitCostMinor = parseDecimalToMinor(line.unitCost, dp);
      } catch {
        throw badRequest('INVALID_AMOUNT', 'Unit cost is not valid');
      }
      if (unitCostMinor < 0n) throw badRequest('INVALID_AMOUNT', 'Unit cost cannot be negative');
      return {
        product,
        qtyMilli,
        unitCostMinor,
        lineTotalMinor: mulQty(unitCostMinor, qtyMilli),
        unitCostBaseMinor: convertMinor(unitCostMinor, currency, tenant.base_currency, rate.scale, rate.num),
      };
    });

    const totalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0n);
    if (totalMinor <= 0n) throw badRequest('ZERO_TOTAL', 'Receipt total must be greater than zero');
    const totalBaseMinor = convertMinor(totalMinor, currency, tenant.base_currency, rate.scale, rate.num);

    let paidMinor = 0n;
    if (input.paidAmount?.trim()) {
      try {
        paidMinor = parseDecimalToMinor(input.paidAmount, dp);
      } catch {
        throw badRequest('INVALID_AMOUNT', 'Paid amount is not valid');
      }
    }
    if (paidMinor < 0n) throw badRequest('INVALID_AMOUNT');
    if (paidMinor > totalMinor) throw badRequest('INVALID_TENDER', 'Paid amount exceeds the total');
    const paidBaseMinor = convertMinor(paidMinor, currency, tenant.base_currency, rate.scale, rate.num);
    const unpaidBaseMinor = totalBaseMinor - paidBaseMinor;

    const number = await nextPurchaseNumber(db, tenantId, branchRow.id, branchRow.code);
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO purchase_receipts
         (tenant_id, branch_id, warehouse_id, supplier_id, number, currency,
          fx_rate_num, fx_rate_scale, subtotal_minor, total_minor, total_base_minor, paid_minor,
          payment_method, due_date, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14::date, CURRENT_DATE + 30),$15,$16)
       RETURNING id`,
      [
        tenantId,
        branchRow.id,
        warehouse.id,
        input.supplierId,
        number,
        currency,
        rate.num.toString(),
        rate.scale.toString(),
        totalMinor.toString(),
        totalMinor.toString(),
        totalBaseMinor.toString(),
        paidMinor.toString(),
        method,
        input.dueDate ?? null,
        input.note ?? null,
        actorUserId,
      ],
    );
    const receiptId = inserted.rows[0].id;

    for (const line of lines) {
      await db.query(
        `INSERT INTO purchase_receipt_lines
           (receipt_id, tenant_id, product_id, name, qty_milli, unit_cost_minor, line_total_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          receiptId,
          tenantId,
          line.product.id,
          line.product.name,
          line.qtyMilli.toString(),
          line.unitCostMinor.toString(),
          line.lineTotalMinor.toString(),
        ],
      );
      if (line.product.track_inventory) {
        await applyStockMovement(db, {
          tenantId,
          warehouseId: warehouse.id,
          productId: line.product.id,
          deltaMilli: line.qtyMilli,
          kind: 'purchase',
          unitCostMinor: line.unitCostBaseMinor,
          refType: 'purchase_receipt',
          refId: receiptId,
          note: `Received ${number}`,
          actorUserId,
        });
      }
      // The latest purchase price becomes the cost basis for future COGS.
      await db.query(
        'UPDATE products SET cost_minor = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2',
        [line.product.id, tenantId, line.unitCostBaseMinor.toString()],
      );
    }

    const paymentAccount = PAYMENT_ACCOUNT_CODE[method] ?? '1000';
    const journalLines: Array<{ accountCode: string; debit?: bigint; credit?: bigint; memo?: string }> = [
      { accountCode: '1200', debit: totalBaseMinor, memo: `Purchase ${number}` },
    ];
    if (paidBaseMinor > 0n) {
      journalLines.push({ accountCode: paymentAccount, credit: paidBaseMinor, memo: `Purchase ${number} — paid` });
    }
    if (unpaidBaseMinor > 0n) {
      journalLines.push({ accountCode: '2000', credit: unpaidBaseMinor, memo: `Purchase ${number} — payable` });
    }
    await postJournalEntry(db, {
      tenantId,
      memo: `Purchase ${number} — ${supplier.rows[0].name}`.slice(0, 200),
      sourceType: 'purchase_receipt',
      sourceId: receiptId,
      actorUserId,
      currency: tenant.base_currency,
      lines: journalLines,
    });

    if (unpaidBaseMinor > 0n) {
      await db.query(
        `INSERT INTO party_ledger
           (tenant_id, party_type, party_id, entry_type, amount_minor, currency, due_date, memo, ref_type, ref_id, actor_user_id)
         VALUES ($1,'supplier',$2,'invoice',$3,$4,COALESCE($5::date, CURRENT_DATE + 30),$6,'purchase_receipt',$7,$8)`,
        [
          tenantId,
          input.supplierId,
          unpaidBaseMinor.toString(),
          tenant.base_currency,
          input.dueDate ?? null,
          `Purchase ${number}`,
          receiptId,
          actorUserId,
        ],
      );
    }

    if (method === 'cash' && paidMinor > 0n) {
      await postCashToSession(db, {
        tenantId,
        branchId: branchRow.id,
        kind: 'supplier_payment',
        amountMinor: -paidMinor,
        currency,
        amountBaseMinor: -paidBaseMinor,
        method,
        refType: 'purchase_receipt',
        refId: receiptId,
        note: `Purchase ${number}`,
        actorUserId,
      });
    }

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: 'purchase.received',
      entityType: 'purchase_receipt',
      entityId: receiptId,
      metadata: {
        number,
        totalMinor: totalMinor.toString(),
        currency,
        baseMinor: totalBaseMinor.toString(),
        paidBaseMinor: paidBaseMinor.toString(),
      },
    });

    return { receiptId, number, totalBaseMinor: totalBaseMinor.toString(), unpaidBaseMinor: unpaidBaseMinor.toString() };
  });
}

export async function listPurchaseReceipts(tenantId: string, limit = 50) {
  return query<{
    id: string;
    number: string;
    supplierName: string;
    branchName: string;
    currency: string;
    totalMinor: string;
    totalBaseMinor: string;
    paidMinor: string;
    status: string;
    dueDate: string | null;
    createdAt: string;
    lineCount: string;
  }>(
    `SELECT pr.id, pr.number, s.name AS "supplierName", b.name AS "branchName",
            pr.currency, pr.total_minor::text AS "totalMinor",
            pr.total_base_minor::text AS "totalBaseMinor", pr.paid_minor::text AS "paidMinor",
            pr.status, pr.due_date AS "dueDate", pr.created_at AS "createdAt",
            (SELECT COUNT(*) FROM purchase_receipt_lines l WHERE l.receipt_id = pr.id)::text AS "lineCount"
       FROM purchase_receipts pr
       JOIN suppliers s ON s.id = pr.supplier_id
       JOIN branches b ON b.id = pr.branch_id
      WHERE pr.tenant_id = $1
      ORDER BY pr.created_at DESC
      LIMIT $2`,
    [tenantId, Math.min(Math.max(limit, 1), 200)],
  );
}

export async function purchaseTotals(tenantId: string, from?: string, to?: string) {
  const row = await queryOne<{ total: string; count: string }>(
    `SELECT COALESCE(SUM(total_base_minor), 0)::text AS total, COUNT(*)::text AS count
       FROM purchase_receipts
      WHERE tenant_id = $1
        AND ($2::date IS NULL OR created_at >= $2::date)
        AND ($3::date IS NULL OR created_at < ($3::date + interval '1 day'))`,
    [tenantId, from ?? null, to ?? null],
  );
  return { totalBaseMinor: row?.total ?? '0', count: Number(row?.count ?? 0) };
}

