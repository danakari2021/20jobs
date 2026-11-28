import type { PoolClient, QueryResultRow } from 'pg';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import {
  allocate,
  convertMinor,
  mulQty,
  parseDecimalToMinor,
  parseQtyMilli,
  taxOf,
} from '../../shared/money';
import { DEFERRED_METHODS, PAYMENT_ACCOUNT_CODE, type PaymentMethodKey } from '../../shared/permissions';
import { query, queryOne, withTransaction } from '../db/pool';
import { badRequest, conflict, forbidden, notFound } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { postCashToSession } from './cash';
import { applyStockMovement, defaultWarehouseForBranch } from './inventory';
import { postJournalEntry } from './ledger';
import { latestRate, type TenantRow } from './tenants';

export interface SaleLineInput {
  productId: string;
  qty: string;
  /** Line discount in the sale currency. */
  discount?: string;
  /** Manual unit-price override (sale currency); requires price:override. */
  unitPrice?: string;
}

export interface SalePaymentInput {
  method: PaymentMethodKey;
  amount: string;
  reference?: string;
}

export type SaleChannel = 'POS' | 'STOREFRONT' | 'CUSTOMER_APP' | 'ADMIN';

export type SalePaymentStatus = 'paid' | 'unpaid' | 'partial' | 'pending_verification' | 'refunded' | 'failed';

export interface SaleFulfillmentInput {
  mode: 'pickup' | 'delivery' | 'appointment' | 'quote' | 'walk_in';
  status?: string;
  address?: Record<string, string> | null;
  zoneId?: string | null;
}

export interface CreateSaleInput {
  currency?: string;
  branchId?: string;
  warehouseId?: string;
  customerId?: string;
  customerName?: string;
  note?: string;
  discount?: string;
  /** Retried submissions with the same key return the original sale. */
  idempotencyKey?: string;
  lines: SaleLineInput[];
  payments: SalePaymentInput[];
  /** Channel that created the order; POS is the default. */
  channel?: SaleChannel;
  /** Online orders start pending confirmation instead of completed. */
  status?: 'completed' | 'pending';
  /** Allow a total that is not tendered yet (cash on delivery, pickup, transfer). */
  allowUnpaid?: boolean;
  paymentStatus?: SalePaymentStatus;
  fulfillment?: SaleFulfillmentInput;
  /** Non-stock charges such as a delivery fee, in the sale currency. */
  fees?: Array<{ name: string; amount: string }>;
  customerNote?: string;
  publicToken?: string;
  metadata?: Record<string, unknown>;
  /** Stock movement kind, so online sales stay distinguishable in stock history. */
  stockKind?: string;
}

interface SaleProductRow {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  price_minor: string;
  cost_minor: string;
  tax_rate_bp: number;
  track_inventory: boolean;
  currency: string;
  is_active: boolean;
}

interface ComputedLine {
  product: SaleProductRow;
  qtyMilli: bigint;
  unitPriceMinor: bigint;
  grossMinor: bigint;
  discountMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  unitCostMinor: bigint;
}

const DEFERRED = new Set<string>(DEFERRED_METHODS);

async function nextSaleNumber(
  db: PoolClient,
  tenantId: string,
  branchId: string,
  prefix: string,
  branchCode: string,
): Promise<string> {
  const row = await db.query<{ value: number }>(
    `INSERT INTO document_sequences (tenant_id, branch_id, doc_type, next_value)
     VALUES ($1, $2, 'sale', 2)
     ON CONFLICT (tenant_id, branch_id, doc_type)
       DO UPDATE SET next_value = document_sequences.next_value + 1
     RETURNING next_value - 1 AS value`,
    [tenantId, branchId],
  );
  const value = row.rows[0]?.value ?? 1;
  return `${prefix}-${branchCode}-${String(value).padStart(6, '0')}`;
}

export async function createSale(params: {
  tenantId: string;
  tenant: TenantRow;
  actorUserId: string | null;
  role: string;
  input: CreateSaleInput;
}) {
  const { tenantId, tenant, actorUserId, role, input } = params;

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw badRequest('EMPTY_CART', 'A sale needs at least one line');
  }
  if (input.lines.length > 200) throw badRequest('CART_TOO_LARGE');

  const saleCurrency = (input.currency ?? tenant.base_currency) as CurrencyCode;
  if (!CURRENCIES[saleCurrency]) throw badRequest('INVALID_CURRENCY');
  if (!tenant.currencies.includes(saleCurrency)) {
    throw badRequest('CURRENCY_NOT_ENABLED', 'This currency is not enabled for the business');
  }
  const saleDp = CURRENCIES[saleCurrency].minorUnits;

  let rate = { num: 1n, scale: 1n, source: 'identity' };
  if (saleCurrency !== tenant.base_currency) {
    const found = await latestRate(tenantId, tenant.base_currency, saleCurrency);
    if (!found) throw badRequest('MISSING_EXCHANGE_RATE', 'No exchange rate for this currency');
    rate = found;
  }

  const canOverridePrice = role === 'owner' || role === 'admin' || role === 'branch_manager';

  // Charges such as a delivery fee are real order lines but never touch stock.
  const feeLines: Array<{ name: string; amountMinor: bigint }> = [];
  for (const fee of input.fees ?? []) {
    let amountMinor: bigint;
    try {
      amountMinor = parseDecimalToMinor(fee.amount, saleDp);
    } catch {
      throw badRequest('INVALID_AMOUNT', 'A charge on this order is not a valid amount');
    }
    if (amountMinor < 0n) throw badRequest('INVALID_AMOUNT');
    if (amountMinor > 0n) feeLines.push({ name: fee.name.trim().slice(0, 120) || 'Charge', amountMinor });
  }
  const feesMinor = feeLines.reduce((sum, fee) => sum + fee.amountMinor, 0n);

  if (input.idempotencyKey) {
    const replay = await findByIdempotencyKey(tenantId, input.idempotencyKey);
    if (replay) return replay;
  }

  try {
    return await withTransaction(async (db) => {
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

    let customer: { id: string; name: string } | null = null;
    if (input.customerId) {
      const found = await db.query<{ id: string; name: string }>(
        'SELECT id, name FROM customers WHERE id = $1 AND tenant_id = $2 AND is_active = true',
        [input.customerId, tenantId],
      );
      if (found.rows.length === 0) throw notFound('CUSTOMER_NOT_FOUND');
      customer = found.rows[0];
    }

    const productIds = Array.from(new Set(input.lines.map((line) => line.productId)));
    const products = await db.query<SaleProductRow>(
      `SELECT id, name, sku, unit, price_minor::text, cost_minor::text, tax_rate_bp,
              track_inventory, currency, is_active
         FROM products
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])
        FOR UPDATE`,
      [tenantId, productIds],
    );
    if (products.rows.length !== productIds.length) throw notFound('PRODUCT_NOT_FOUND');
    const byId = new Map(products.rows.map((row) => [row.id, row]));

    // ---- line pricing (server authority: client prices are ignored) ----
    const lines: ComputedLine[] = [];
    for (const line of input.lines) {
      const product = byId.get(line.productId);
      if (!product) throw notFound('PRODUCT_NOT_FOUND');
      if (!product.is_active) throw conflict('PRODUCT_INACTIVE', `${product.name} is archived`);

      const qtyMilli = parseQtyMilli(line.qty);
      if (qtyMilli <= 0n) throw badRequest('INVALID_QTY', 'Quantity must be positive');

      let unitPriceMinor = convertMinor(
        BigInt(product.price_minor),
        tenant.base_currency,
        saleCurrency,
        rate.num,
        rate.scale,
      );
      if (line.unitPrice !== undefined && line.unitPrice !== null && line.unitPrice !== '') {
        if (!canOverridePrice) throw forbidden('PRICE_OVERRIDE_DENIED', 'You cannot override prices');
        unitPriceMinor = parseDecimalToMinor(line.unitPrice, saleDp);
        if (unitPriceMinor < 0n) throw badRequest('INVALID_AMOUNT');
      }

      const grossMinor = mulQty(unitPriceMinor, qtyMilli);
      let discountMinor = line.discount ? parseDecimalToMinor(line.discount, saleDp) : 0n;
      if (discountMinor < 0n) throw badRequest('INVALID_DISCOUNT');
      if (discountMinor > grossMinor) discountMinor = grossMinor;

      const netMinor = grossMinor - discountMinor;
      const taxMinor = taxOf(netMinor, product.tax_rate_bp);

      lines.push({
        product,
        qtyMilli,
        unitPriceMinor,
        grossMinor,
        discountMinor,
        taxMinor,
        totalMinor: netMinor + taxMinor,
        unitCostMinor: BigInt(product.cost_minor),
      });
    }

    const subtotalMinor = lines.reduce((sum, line) => sum + line.grossMinor, 0n) + feesMinor;
    let discountMinor = lines.reduce((sum, line) => sum + line.discountMinor, 0n);
    const orderDiscount = input.discount ? parseDecimalToMinor(input.discount, saleDp) : 0n;
    if (orderDiscount < 0n) throw badRequest('INVALID_DISCOUNT');
    if (orderDiscount > 0n) {
      const weights = lines.map((line) => line.grossMinor - line.discountMinor);
      const shares = allocate(orderDiscount, weights);
      lines.forEach((line, index) => {
        const share = shares[index];
        if (share > 0n) {
          line.discountMinor += share;
          const netMinor = line.grossMinor - line.discountMinor;
          line.taxMinor = taxOf(netMinor, line.product.tax_rate_bp);
          line.totalMinor = netMinor + line.taxMinor;
        }
      });
      discountMinor = lines.reduce((sum, line) => sum + line.discountMinor, 0n);
    }

    const taxMinor = lines.reduce((sum, line) => sum + line.taxMinor, 0n);
    const totalMinor = lines.reduce((sum, line) => sum + line.totalMinor, 0n) + feesMinor;
    if (totalMinor <= 0n) throw badRequest('ZERO_TOTAL', 'Sale total must be greater than zero');

    const totalBaseMinor = convertMinor(
      totalMinor,
      saleCurrency,
      tenant.base_currency,
      rate.scale,
      rate.num,
    );

    // ---- tenders ----
    const enabledMethods = new Set<string>(tenant.payment_methods);
    let tendered = 0n;
    let deferred = 0n;
    const payments = (input.payments ?? []).map((payment) => {
      if (!enabledMethods.has(payment.method)) {
        throw badRequest('PAYMENT_METHOD_DISABLED', `Payment method ${payment.method} is not enabled`);
      }
      const amountMinor = parseDecimalToMinor(payment.amount, saleDp);
      if (amountMinor <= 0n) throw badRequest('INVALID_AMOUNT', 'Payment amount must be positive');
      if (DEFERRED.has(payment.method)) deferred += amountMinor;
      else tendered += amountMinor;
      return { ...payment, amountMinor };
    });

    if (deferred > 0n && tendered > totalMinor) throw badRequest('INVALID_TENDER');
    const changeMinor = tendered > totalMinor ? tendered - totalMinor : 0n;
    const paidMinor = tendered - changeMinor;
    const receivableMinor = totalMinor - paidMinor;
    if (receivableMinor > 0n && deferred === 0n && !input.allowUnpaid) {
      throw badRequest('INSUFFICIENT_PAYMENT', 'Tendered amount does not cover the total');
    }

    // ---- persist sale ----
    const status = input.status ?? 'completed';
    const paymentStatus: SalePaymentStatus =
      input.paymentStatus ?? (paidMinor >= totalMinor ? 'paid' : paidMinor > 0n ? 'partial' : 'unpaid');
    const fulfillmentStatus = input.fulfillment?.status ?? (status === 'completed' ? 'completed' : 'pending');
    const channel: SaleChannel = input.channel ?? 'POS';

    const number = await nextSaleNumber(db, tenantId, branchRow.id, tenant.invoice_prefix, branchRow.code);
    const saleRow = await db.query<{ id: string }>(
      `INSERT INTO sales
         (tenant_id, branch_id, warehouse_id, number, customer_name, customer_id, idempotency_key,
          status, currency, fx_rate_num, fx_rate_scale, subtotal_minor, discount_minor, tax_minor,
          total_minor, total_base_minor, paid_minor, change_minor, payment_summary, cashier_user_id,
          source_channel, payment_status, fulfillment_mode, fulfillment_status, delivery_address,
          customer_note, channel_metadata, public_token)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
               $21,$22,$23,$24,$25,$26,$27,$28)
       RETURNING id`,
      [
        tenantId,
        branchRow.id,
        warehouse.id,
        number,
        customer?.name ?? (input.customerName?.trim() || null),
        customer?.id ?? null,
        input.idempotencyKey ?? null,
        status,
        saleCurrency,
        rate.num.toString(),
        rate.scale.toString(),
        subtotalMinor.toString(),
        discountMinor.toString(),
        taxMinor.toString(),
        totalMinor.toString(),
        totalBaseMinor.toString(),
        paidMinor.toString(),
        changeMinor.toString(),
        JSON.stringify(
          payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor.toString(), deferred: DEFERRED.has(p.method) })),
        ),
        actorUserId,
        channel,
        paymentStatus,
        input.fulfillment?.mode ?? null,
        fulfillmentStatus,
        input.fulfillment?.address ? JSON.stringify(input.fulfillment.address) : null,
        input.customerNote?.trim().slice(0, 1000) || null,
        JSON.stringify({ ...(input.metadata ?? {}), zoneId: input.fulfillment?.zoneId ?? null, note: input.note ?? null }),
        input.publicToken ?? null,
      ],
    );
    const saleId = saleRow.rows[0].id;

    const baseShares = allocate(totalBaseMinor, [
      ...lines.map((line) => line.totalMinor),
      ...feeLines.map((fee) => fee.amountMinor),
    ]);

    for (const [index, line] of lines.entries()) {
      await db.query(
        `INSERT INTO sale_lines
           (sale_id, tenant_id, product_id, name, sku, unit, qty_milli, unit_price_minor,
            discount_minor, tax_rate_bp, tax_minor, line_total_minor, line_total_base_minor, unit_cost_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          saleId,
          tenantId,
          line.product.id,
          line.product.name,
          line.product.sku,
          line.product.unit,
          line.qtyMilli.toString(),
          line.unitPriceMinor.toString(),
          line.discountMinor.toString(),
          line.product.tax_rate_bp,
          line.taxMinor.toString(),
          line.totalMinor.toString(),
          baseShares[index].toString(),
          line.unitCostMinor.toString(),
        ],
      );
    }

    for (const [index, fee] of feeLines.entries()) {
      await db.query(
        `INSERT INTO sale_lines
           (sale_id, tenant_id, product_id, name, sku, unit, qty_milli, unit_price_minor,
            discount_minor, tax_rate_bp, tax_minor, line_total_minor, line_total_base_minor, unit_cost_minor)
         VALUES ($1,$2,NULL,$3,NULL,'charge',1000,$4,0,0,0,$4,$5,0)`,
        [
          saleId,
          tenantId,
          fee.name,
          fee.amountMinor.toString(),
          baseShares[lines.length + index].toString(),
        ],
      );
    }

    for (const payment of payments) {
      await db.query(
        `INSERT INTO sale_payments (tenant_id, sale_id, method, amount_minor, currency, amount_base_minor, reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          tenantId,
          saleId,
          payment.method,
          payment.amountMinor.toString(),
          saleCurrency,
          convertMinor(payment.amountMinor, saleCurrency, tenant.base_currency, rate.scale, rate.num).toString(),
          payment.reference ?? null,
        ],
      );
    }

    // ---- inventory (immutable movements, guarded against negative stock) ----
    for (const line of lines) {
      if (!line.product.track_inventory) continue;
      await applyStockMovement(db, {
        tenantId,
        warehouseId: warehouse.id,
        productId: line.product.id,
        deltaMilli: -line.qtyMilli,
        kind: input.stockKind ?? 'sale',
        unitCostMinor: line.unitCostMinor,
        refType: 'sale',
        refId: saleId,
        actorUserId,
      });
    }

    // ---- accounting ----
    // Amounts are derived so the entry balances EXACTLY in base minor units:
    // debits (tenders + receivable) == credits (revenue + tax + change).
    const taxBaseMinor = convertMinor(taxMinor, saleCurrency, tenant.base_currency, rate.scale, rate.num);
    const netBaseMinor = totalBaseMinor - taxBaseMinor;
    const paidBaseMinor = convertMinor(paidMinor, saleCurrency, tenant.base_currency, rate.scale, rate.num);
    let receivableBaseMinor = totalBaseMinor - paidBaseMinor;
    if (receivableBaseMinor < 0n) receivableBaseMinor = 0n;

    const nonDeferred = payments.filter((p) => !DEFERRED.has(p.method));
    const tenderedBaseMinor = convertMinor(
      tendered,
      saleCurrency,
      tenant.base_currency,
      rate.scale,
      rate.num,
    );
    const changeBaseMinor = tenderedBaseMinor + receivableBaseMinor - totalBaseMinor;
    if (changeBaseMinor < 0n) {
      throw badRequest('INVALID_TENDER', 'Tendered amount cannot be less than the total');
    }
    const tenderShares = allocate(
      tenderedBaseMinor,
      nonDeferred.map((p) => p.amountMinor),
    );

    const journalLines: Array<{ accountCode: string; debit?: bigint; credit?: bigint; memo?: string }> = [];
    nonDeferred.forEach((payment, index) => {
      const share = tenderShares[index] ?? 0n;
      if (share > 0n) {
        journalLines.push({
          accountCode: PAYMENT_ACCOUNT_CODE[payment.method] ?? '1000',
          debit: share,
          memo: `Sale ${number} — ${payment.method}`,
        });
      }
    });
    if (receivableBaseMinor > 0n) {
      journalLines.push({
        accountCode: '1100',
        debit: receivableBaseMinor,
        memo: `Sale ${number} — receivable`,
      });
    }
    journalLines.push({
      accountCode: '4000',
      credit: netBaseMinor,
      memo: `Sale ${number} — revenue`,
    });
    if (taxBaseMinor > 0n) {
      journalLines.push({ accountCode: '2200', credit: taxBaseMinor, memo: `Sale ${number} — tax` });
    }
    if (changeBaseMinor > 0n) {
      journalLines.push({ accountCode: '1000', credit: changeBaseMinor, memo: `Sale ${number} — change` });
    }

    const cogsBaseMinor = lines.reduce(
      (sum, line) => sum + (line.product.track_inventory ? mulQty(line.unitCostMinor, line.qtyMilli) : 0n),
      0n,
    );
    if (cogsBaseMinor > 0n) {
      journalLines.push({ accountCode: '5000', debit: cogsBaseMinor, memo: `Sale ${number} — COGS` });
      journalLines.push({ accountCode: '1200', credit: cogsBaseMinor, memo: `Sale ${number} — inventory` });
    }

    await postJournalEntry(db, {
      tenantId,
      memo: `Sale ${number}`,
      sourceType: 'sale',
      sourceId: saleId,
      actorUserId,
      currency: tenant.base_currency,
      lines: journalLines,
    });

    // ---- receivable account for this customer ----
    if (receivableBaseMinor > 0n && customer) {
      const limitRow = await db.query<{ credit_limit_minor: string }>(
        'SELECT credit_limit_minor::text FROM customers WHERE id = $1 AND tenant_id = $2',
        [customer.id, tenantId],
      );
      const limit = BigInt(limitRow.rows[0]?.credit_limit_minor ?? '0');
      if (limit > 0n) {
        const balanceRow = await db.query<{ balance: string }>(
          `SELECT COALESCE(SUM(amount_minor), 0)::text AS balance
             FROM party_ledger
            WHERE tenant_id = $1 AND party_type = 'customer' AND party_id = $2`,
          [tenantId, customer.id],
        );
        if (BigInt(balanceRow.rows[0].balance) + receivableBaseMinor > limit) {
          throw conflict('CREDIT_LIMIT_EXCEEDED', `${customer.name} has reached the credit limit`);
        }
      }
      const creditDays = Math.min(
        Math.max(Math.trunc(Number((tenant.settings as Record<string, unknown>)?.creditDays ?? 30)) || 30, 0),
        365,
      );
      await db.query(
        `INSERT INTO party_ledger
           (tenant_id, party_type, party_id, entry_type, amount_minor, currency, due_date, memo, ref_type, ref_id, actor_user_id)
         VALUES ($1,'customer',$2,'invoice',$3,$4, CURRENT_DATE + $5::int, $6, 'sale', $7, $8)`,
        [
          tenantId,
          customer.id,
          receivableBaseMinor.toString(),
          tenant.base_currency,
          creditDays,
          `Sale ${number}`,
          saleId,
          actorUserId,
        ],
      );
    }

    // ---- cash drawer: only physical cash lands in the register ----
    const cashTendered = payments
      .filter((payment) => payment.method === 'cash')
      .reduce((sum, payment) => sum + payment.amountMinor, 0n);
    const cashChange = changeMinor > cashTendered ? cashTendered : changeMinor;
    const cashNetMinor = cashTendered - cashChange;
    if (cashNetMinor > 0n) {
      await postCashToSession(db, {
        tenantId,
        branchId: branchRow.id,
        kind: 'sale',
        amountMinor: cashNetMinor,
        currency: saleCurrency,
        amountBaseMinor: convertMinor(cashNetMinor, saleCurrency, tenant.base_currency, rate.scale, rate.num),
        method: 'cash',
        refType: 'sale',
        refId: saleId,
        note: number,
        actorUserId,
      });
    }

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: channel === 'POS' ? 'sale.completed' : 'order.placed',
      entityType: 'sale',
      entityId: saleId,
      metadata: {
        number,
        channel,
        status,
        paymentStatus,
        totalMinor: totalMinor.toString(),
        currency: saleCurrency,
        baseMinor: totalBaseMinor.toString(),
        fxRate: `${rate.num}/${rate.scale}`,
      },
    });

    return {
      saleId,
      number,
      changeMinor: changeMinor.toString(),
      totalBaseMinor: totalBaseMinor.toString(),
      branchId: branchRow.id,
      warehouseId: warehouse.id,
      status,
      paymentStatus,
      fulfillmentStatus,
      publicToken: input.publicToken ?? null,
      duplicate: false,
    };
    });
  } catch (error) {
    // A concurrent duplicate submission loses the unique race, not the sale.
    if (input.idempotencyKey && (error as { code?: string }).code === '23505') {
      const replay = await findByIdempotencyKey(tenantId, input.idempotencyKey);
      if (replay) return replay;
    }
    throw error;
  }
}

async function findByIdempotencyKey(tenantId: string, key: string) {
  const row = await queryOne<{
    id: string;
    number: string;
    change_minor: string;
    total_base_minor: string;
    branch_id: string;
    warehouse_id: string;
    status: string;
    payment_status: string;
    fulfillment_status: string | null;
    public_token: string | null;
  }>(
    `SELECT id, number, change_minor::text, total_base_minor::text, branch_id, warehouse_id,
            status, payment_status, fulfillment_status, public_token
       FROM sales WHERE tenant_id = $1 AND idempotency_key = $2`,
    [tenantId, key],
  );
  if (!row) return null;
  return {
    saleId: row.id,
    number: row.number,
    changeMinor: row.change_minor,
    totalBaseMinor: row.total_base_minor,
    branchId: row.branch_id,
    warehouseId: row.warehouse_id,
    status: row.status,
    paymentStatus: row.payment_status,
    fulfillmentStatus: row.fulfillment_status,
    publicToken: row.public_token,
    duplicate: true,
  };
}

export async function listSales(
  tenantId: string,
  options: {
    from?: string;
    to?: string;
    branchId?: string;
    status?: string;
    channel?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params: unknown[] = [tenantId];
  const filters = ['s.tenant_id = $1'];
  if (options.from) {
    params.push(options.from);
    filters.push(`s.created_at >= $${params.length}::date`);
  }
  if (options.to) {
    params.push(options.to);
    filters.push(`s.created_at < ($${params.length}::date + interval '1 day')`);
  }
  if (options.branchId) {
    params.push(options.branchId);
    filters.push(`s.branch_id = $${params.length}`);
  }
  if (options.status) {
    params.push(options.status);
    filters.push(`s.status = $${params.length}`);
  }
  const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 200);
  const page = Math.max(options.page ?? 1, 1);
  params.push(pageSize, (page - 1) * pageSize);

  if (options.channel) {
    params.push(options.channel);
    filters.push(`s.source_channel = $${params.length}`);
  }

  const rows = await query<{
    id: string;
    number: string;
    status: string;
    currency: string;
    customerName: string | null;
    totalMinor: string;
    totalBaseMinor: string;
    createdAt: string;
    cashierName: string | null;
    lineCount: string;
    sourceChannel: string;
    paymentStatus: string;
    fulfillmentStatus: string | null;
  }>(
    `SELECT s.id, s.number, s.status, s.currency,
            s.customer_name AS "customerName",
            s.total_minor::text AS "totalMinor",
            s.total_base_minor::text AS "totalBaseMinor",
            s.created_at AS "createdAt",
            s.source_channel AS "sourceChannel",
            s.payment_status AS "paymentStatus",
            s.fulfillment_status AS "fulfillmentStatus",
            u.full_name AS "cashierName",
            (SELECT COUNT(*) FROM sale_lines sl WHERE sl.sale_id = s.id)::text AS "lineCount"
       FROM sales s
       LEFT JOIN users u ON u.id = s.cashier_user_id
      WHERE ${filters.join(' AND ')}
      ORDER BY s.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  const count = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM sales s WHERE ${filters.join(' AND ')}`,
    params.slice(0, params.length - 2),
  );

  return { items: rows, total: Number(count?.count ?? 0), page, pageSize };
}

interface SaleHeader extends QueryResultRow {
  id: string;
  number: string;
  status: string;
  currency: string;
  baseCurrency: string;
  customerName: string | null;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  totalBaseMinor: string;
  paidMinor: string;
  changeMinor: string;
  fxRateNum: string;
  fxRateScale: string;
  createdAt: string;
  branchName: string;
  cashierName: string | null;
  sourceChannel: string;
  paymentStatus: string;
  fulfillmentMode: string | null;
  fulfillmentStatus: string | null;
  deliveryAddress: Record<string, string> | null;
  customerNote: string | null;
  channelMetadata: Record<string, unknown>;
  customerId: string | null;
  customerPhone: string | null;
  publicToken: string | null;
}

export async function getSale(tenantId: string, saleId: string) {
  const sale = await queryOne<SaleHeader>(
    `SELECT s.id, s.number, s.status, s.currency, s.customer_name AS "customerName",
            s.subtotal_minor::text AS "subtotalMinor", s.discount_minor::text AS "discountMinor",
            s.tax_minor::text AS "taxMinor", s.total_minor::text AS "totalMinor",
            s.total_base_minor::text AS "totalBaseMinor", s.paid_minor::text AS "paidMinor",
            s.change_minor::text AS "changeMinor", s.fx_rate_num::text AS "fxRateNum",
            s.fx_rate_scale::text AS "fxRateScale", s.created_at AS "createdAt",
            b.name AS "branchName", u.full_name AS "cashierName", t.base_currency AS "baseCurrency",
            s.source_channel AS "sourceChannel", s.payment_status AS "paymentStatus",
            s.fulfillment_mode AS "fulfillmentMode", s.fulfillment_status AS "fulfillmentStatus",
            s.delivery_address AS "deliveryAddress", s.customer_note AS "customerNote",
            s.channel_metadata AS "channelMetadata", s.customer_id AS "customerId",
            c.phone AS "customerPhone", s.public_token AS "publicToken"
       FROM sales s
       JOIN branches b ON b.id = s.branch_id
       JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN users u ON u.id = s.cashier_user_id
       LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.tenant_id = $1 AND s.id = $2`,
    [tenantId, saleId],
  );
  if (!sale) throw notFound('SALE_NOT_FOUND');

  const lines = await query<{
    id: string;
    name: string;
    sku: string | null;
    unit: string;
    qtyMilli: string;
    unitPriceMinor: string;
    discountMinor: string;
    taxMinor: string;
    lineTotalMinor: string;
    taxRateBp: number;
    productId: string | null;
  }>(
    `SELECT id, name, sku, unit, qty_milli::text AS "qtyMilli",
            unit_price_minor::text AS "unitPriceMinor", discount_minor::text AS "discountMinor",
            tax_minor::text AS "taxMinor", line_total_minor::text AS "lineTotalMinor",
            tax_rate_bp AS "taxRateBp", product_id AS "productId"
       FROM sale_lines WHERE sale_id = $1 ORDER BY id`,
    [saleId],
  );
  const payments = await query<{
    id: string;
    method: string;
    amountMinor: string;
    currency: string;
    amountBaseMinor: string;
    reference: string | null;
  }>(
    `SELECT id, method, amount_minor::text AS "amountMinor", currency,
            amount_base_minor::text AS "amountBaseMinor", reference
       FROM sale_payments WHERE sale_id = $1 ORDER BY created_at`,
    [saleId],
  );
  const history = await query<{
    status: string;
    paymentStatus: string | null;
    note: string | null;
    actorKind: string;
    at: string;
  }>(
    `SELECT status, payment_status AS "paymentStatus", note, actor_kind AS "actorKind",
            created_at AS "at"
       FROM order_status_history WHERE sale_id = $1 ORDER BY created_at`,
    [saleId],
  );
  return { ...sale, lines, payments, history };
}

/**
 * Voids a completed sale without deleting anything: stock is returned through
 * reversing movements and the ledger receives a mirror-image entry.
 */
export async function voidSale(
  tenantId: string,
  actorUserId: string | null,
  saleId: string,
  options: { statuses?: string[]; newStatus?: 'voided' | 'cancelled'; reason?: string } = {},
) {
  return withTransaction(async (db) => {
    const sale = await db.query<{
      id: string;
      number: string;
      status: string;
      warehouse_id: string;
      currency: string;
      customer_id: string | null;
    }>(
      'SELECT id, number, status, warehouse_id, currency, customer_id FROM sales WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
      [tenantId, saleId],
    );
    if (sale.rows.length === 0) throw notFound('SALE_NOT_FOUND');
    const row = sale.rows[0];
    const allowedStatuses = options.statuses ?? ['completed'];
    if (!allowedStatuses.includes(row.status)) {
      throw conflict('SALE_NOT_VOIDABLE', 'This order can no longer be cancelled');
    }

    const lines = await db.query<{ product_id: string | null; qty_milli: string; unit_cost_minor: string }>(
      'SELECT product_id, qty_milli::text, unit_cost_minor::text FROM sale_lines WHERE sale_id = $1',
      [saleId],
    );
    for (const line of lines.rows) {
      if (!line.product_id) continue;
      const product = await db.query<{ track_inventory: boolean }>(
        'SELECT track_inventory FROM products WHERE id = $1 AND tenant_id = $2',
        [line.product_id, tenantId],
      );
      if (!product.rows[0]?.track_inventory) continue;
      await applyStockMovement(db, {
        tenantId,
        warehouseId: row.warehouse_id,
        productId: line.product_id,
        deltaMilli: BigInt(line.qty_milli),
        kind: 'sale_void',
        unitCostMinor: BigInt(line.unit_cost_minor),
        refType: 'sale',
        refId: saleId,
        note: `Void ${row.number}`,
        actorUserId,
      });
    }

    const baseCurrencyRow = await queryOne<{ base_currency: string }>(
      'SELECT base_currency FROM tenants WHERE id = $1',
      [tenantId],
    );
    const original = await query<{ account_id: string; debit_minor: string; credit_minor: string; currency: string }>(
      `SELECT jl.account_id, jl.debit_minor::text, jl.credit_minor::text, jl.currency
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.entry_id
        WHERE je.tenant_id = $1 AND je.source_type = 'sale' AND je.source_id = $2`,
      [tenantId, saleId],
    );
    const codes = await db.query<{ id: string; code: string }>(
      'SELECT id, code FROM accounts WHERE tenant_id = $1',
      [tenantId],
    );
    const codeById = new Map(codes.rows.map((r) => [r.id, r.code]));

    await postJournalEntry(db, {
      tenantId,
      memo: `Void sale ${row.number}`,
      sourceType: 'sale_void',
      sourceId: saleId,
      actorUserId,
      currency: baseCurrencyRow?.base_currency ?? row.currency,
      lines: original.map((line) => ({
        accountCode: codeById.get(line.account_id) ?? '4000',
        debit: BigInt(line.credit_minor),
        credit: BigInt(line.debit_minor),
        memo: `Void ${row.number}`,
      })),
    });

    // Reversing the invoice keeps the customer's receivable at zero.
    const ledger = await db.query<{ amount: string }>(
      `SELECT COALESCE(SUM(amount_minor), 0)::text AS amount
         FROM party_ledger
        WHERE tenant_id = $1 AND party_type = 'customer' AND ref_type = 'sale' AND ref_id = $2`,
      [tenantId, saleId],
    );
    const outstanding = BigInt(ledger.rows[0]?.amount ?? '0');
    if (outstanding !== 0n && row.customer_id) {
      await db.query(
        `INSERT INTO party_ledger
           (tenant_id, party_type, party_id, entry_type, amount_minor, currency, memo, ref_type, ref_id, actor_user_id)
         VALUES ($1,'customer',$2,'adjustment',$3,$4,$5,'sale',$6,$7)`,
        [
          tenantId,
          row.customer_id,
          (-outstanding).toString(),
          baseCurrencyRow?.base_currency ?? row.currency,
          options.reason ?? `Reversal ${row.number}`,
          saleId,
          actorUserId,
        ],
      );
    }

    await db.query('UPDATE sales SET status = $3, voided_at = now(), voided_by = $4 WHERE id = $1 AND tenant_id = $2', [
      saleId,
      tenantId,
      options.newStatus ?? 'voided',
      actorUserId,
    ]);

    await recordAudit(db, {
      tenantId,
      actorUserId,
      action: 'sale.voided',
      entityType: 'sale',
      entityId: saleId,
      metadata: { number: row.number },
    });

    return { ok: true };
  });
}
